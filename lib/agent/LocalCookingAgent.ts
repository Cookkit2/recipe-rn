import { matchesRecipeIngredient } from "~/utils/recipe-ingredient-match";
import type { AgentTurnInput, AgentEvent, CookingAgent } from "./types";
import {
  analyzePantryDiet,
  rankRecipes,
  type CatalogRecipe,
  type PantryItem,
  type CookingDataClient,
} from "./tools/planning";
import { formatDietAnalysis } from "./diet-analysis";
import { runGetPantry, formatPantryReadPages } from "./pantry-read";

type Intent = "pantry" | "diet" | "recipes" | "expiring" | "quick";
type Classifier = (query: string) => Promise<string>;

export async function readIntent(query: string, classify?: Classifier): Promise<Intent | null> {
  const text = query
    .trim()
    .toLowerCase()
    .replace(/[?!\.]+$/, "");
  if (
    !text ||
    text.length > 400 ||
    /\b(add|buy|remove|delete|put|move|change|merge|rename|update|set|plan|and then|also|instead|order|save|replace|subtract)\b|[;\n]/.test(
      text
    )
  )
    return null;
  if (
    /^(?:show|list|describe|what(?:'s| is| do i have)(?: in)?) (?:me )?(?:my |the )?(?:pantry|fridge|ingredients|inventory)(?: contents)?$/.test(
      text
    )
  )
    return "pantry";
  if (
    /^(?:any )?(?:dietary insights?|diet check|check my diet|analyze my diet)(?: for me)?$/.test(
      text
    )
  )
    return "diet";
  if (
    /^(?:what can i (?:cook|make)(?: tonight| with (?:my ingredients|what i have|the ingredients in my pantry))?|(?:suggest|show|find)(?: me)? (?:some )?recipes|recipe ideas)$/.test(
      text
    )
  )
    return "recipes";
  if (text === "what can i cook using the food expiring soon in my pantry") return "expiring";
  if (text === "suggest a quick dinner using my pantry ingredients") return "quick";
  if (!classify) return null;
  // Foundation Models can punctuate a one-word response (e.g. "recipes.").
  const raw = await classify(text).catch(() => "other");
  const intent = typeof raw === "string" ? raw.trim().toLowerCase().replace(/\.$/, "") : null;
  return intent === "pantry" || intent === "recipes" || intent === "diet" ? intent : null;
}

function localSuggestions(
  intent: "quick" | "expiring" | "recipes",
  pantry: PantryItem[],
  catalog: CatalogRecipe[]
) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const until = new Date(today);
  until.setDate(until.getDate() + 4);
  const available = pantry.filter(
    (item) =>
      (item.quantity == null || item.quantity > 0) &&
      (!item.expiryDate || Date.parse(item.expiryDate) >= +today)
  );
  const names = available.map((item) => item.name);
  if (intent === "recipes") return { names, candidates: catalog };
  if (intent === "quick") {
    const candidates = catalog.filter((recipe) => {
      const tags = recipe.tags.map((tag) => tag.toLowerCase());
      const cook = recipe.cookMinutes;
      const prep = recipe.prepMinutes ?? 0;
      return (
        (tags.includes("meal") || tags.includes("dinner")) &&
        cook != null &&
        cook > 0 &&
        prep >= 0 &&
        cook + prep <= 30
      );
    });
    return { names, candidates };
  }
  const soon = available.filter((item) => item.expiryDate && Date.parse(item.expiryDate) < +until);
  const candidates = soon.length
    ? catalog.filter((recipe) =>
        recipe.ingredients.some((ingredient) =>
          soon.some((item) => matchesRecipeIngredient(item.name, ingredient.name))
        )
      )
    : [];
  return { names, candidates };
}

// Writes and multi-step requests stay with the existing tool authorization flow.
export class LocalCookingAgent implements CookingAgent {
  readonly kind = "local" as const;
  constructor(
    private data: Pick<CookingDataClient, "listPantry" | "getDietProfile" | "listRecipes">,
    private fallback?: CookingAgent,
    private classify?: Classifier
  ) {}
  async *stream(input: AgentTurnInput): AsyncIterable<AgentEvent> {
    const message = input.messages.at(-1);
    if (input.signal?.aborted) return;
    const intent =
      message?.role === "user" && !input.pendingRequest
        ? await readIntent(message.content, this.classify)
        : null;
    if (input.signal?.aborted) return;
    if (!intent) {
      if (this.fallback) yield* this.fallback.stream(input);
      else
        yield {
          type: "request-message",
          message: "Try asking what’s in your pantry, what you can cook, or for dietary insights.",
        };
      return;
    }
    const toolName =
      intent === "pantry" ? "get_pantry" : intent === "diet" ? "analyze_diet" : "suggest_recipes";
    const toolCallId = "local-" + toolName;
    yield { type: "tool-call", toolCallId, toolName, input: {} };
    try {
      let text = "";
      if (intent === "pantry") {
        const rows = await this.data.listPantry();
        const pages = [];
        for (let offset = 0; offset < Math.max(rows.length, 1); offset += 100) {
          if (input.signal?.aborted) return;
          const output = await runGetPantry(
            { listPantry: async () => rows },
            { offset, limit: 100 }
          );
          pages.push(output);
          yield { type: "tool-result", toolName, toolCallId, output };
        }
        text = formatPantryReadPages(pages);
      } else {
        const [pantry, profile] = await Promise.all([
          this.data.listPantry(),
          this.data.getDietProfile(),
        ]);
        if (input.signal?.aborted) return;
        if (intent === "diet") {
          const output = analyzePantryDiet(pantry, profile);
          text = formatDietAnalysis(output);
          yield { type: "tool-result", toolName, toolCallId, output };
          yield { type: "text-delta", text };
        } else {
          const catalog = await this.data.listRecipes();
          if (input.signal?.aborted) return;
          const { names, candidates } = localSuggestions(intent, pantry, catalog.recipes);
          const recipes = rankRecipes(candidates, names, profile, 5);
          yield {
            type: "tool-result",
            toolName,
            toolCallId,
            output: { recipes, pantryCount: pantry.length, truncated: catalog.truncated },
          };
          text = recipes.map((r) => r.title).join(", ");
        }
      }
      yield { type: "finish", text };
    } catch {
      if (!input.signal?.aborted)
        yield {
          type: "tool-error",
          toolName,
          toolCallId,
          error: "Couldn’t read saved items. Please try again.",
        };
    }
  }
}
