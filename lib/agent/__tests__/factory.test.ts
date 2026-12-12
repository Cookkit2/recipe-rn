import { LocalCookingAgent, readIntent } from "../LocalCookingAgent";
import { createCookingAgent } from "../factory";
import { NebiusCookingAgent } from "../NebiusCookingAgent";
import { AgentUnavailableError } from "../types";
import type { CatalogRecipe, CookingDataClient } from "../tools/planning";

const data = {
  listPantry: async () => [],
  addIngredient: async () => ({ ok: false as const, error: "unused" }),
  removeIngredient: async () => ({ ok: false as const, error: "unused" }),
  getDietProfile: async () => ({
    diet: null,
    allergens: [],
    macroTarget: null,
    source: "none" as const,
  }),
  listRecipes: async () => ({ recipes: [], truncated: false }),
} satisfies CookingDataClient;

it("returns the Nebius agent by default", () => {
  const agent = createCookingAgent({ data });
  expect(agent).toBeInstanceOf(NebiusCookingAgent);
  expect(agent.kind).toBe("nebius");
});

it("requires data for the local agent", () => {
  expect(() => createCookingAgent({ kind: "local" })).toThrow(AgentUnavailableError);
});

it("maps an injected model stream without calling Nebius", async () => {
  const agent = createCookingAgent({
    data,
    streamTurn: async function* () {
      yield { type: "text-delta", text: "Hello" };
      yield { type: "finish", finishReason: "stop" };
    },
  });
  const events = [];
  for await (const event of agent.stream({ messages: [] })) events.push(event);
  expect(events.map((event) => event.type)).toEqual(["text-delta", "finish"]);
});

it("reports an unavailable connection without exposing configuration details", async () => {
  const agent = createCookingAgent({
    data,
    config: { apiKey: "", model: "", baseURL: "https://api.tokenfactory.nebius.com/v1" },
  });
  const events = [];
  for await (const event of agent.stream({
    messages: [{ id: "1", role: "user", content: "What can I cook?" }],
  })) {
    events.push(event);
  }
  expect(events[0]).toMatchObject({ type: "error" });
  expect(events[0]?.type === "error" ? events[0].message : "").toBe(
    "The assistant is temporarily unavailable. Please try again later."
  );
});

it.each([
  ["what can I cook?", "suggest_recipes"],
  ["What can I cook with the ingredients in my pantry?", "suggest_recipes"],
  ["any dietary insight for me", "analyze_diet"],
  ["show my pantry", "get_pantry"],
])("handles %s without network access", async (content, toolName) => {
  const events = [];
  for await (const event of createCookingAgent({ kind: "local", data }).stream({
    messages: [{ id: "u", role: "user", content }],
  }))
    events.push(event);
  expect(events).toEqual(
    expect.arrayContaining([expect.objectContaining({ type: "tool-result", toolName })])
  );
  expect(events.at(-1)?.type).toBe("finish");
});
it("uses only allowlisted local classifications and hands writes to the authorized flow once", async () => {
  const classify = jest.fn(async () => "pantry");
  const fallback = jest.fn(async function* () {
    yield { type: "finish" as const, text: "cloud" };
  });
  const agent = new LocalCookingAgent(data, { kind: "nebius", stream: fallback }, classify);
  for (const content of ["what is on my shelves?", "add two eggs"]) {
    for await (const event of agent.stream({ messages: [{ id: "u", role: "user", content }] })) {
      expect(event.type).not.toBe("error");
    }
  }
  expect(classify).toHaveBeenCalledTimes(1);
  expect(fallback).toHaveBeenCalledTimes(1);
  expect(await readIntent("what is on my shelves?", async () => "remove_ingredient")).toBeNull();
});

describe("offline pantry starter filters", () => {
  const expiry = "What can I cook using the food expiring soon in my pantry?";
  const quick = "Suggest a quick dinner using my pantry ingredients.";
  const item = (name: string, expiryDate: string | null = null, quantity = 1) => ({
    id: name,
    name,
    quantity,
    unit: "count",
    expiryDate,
    householdId: null,
    addedByUserId: null,
  });
  const recipe = (title: string, names: string[], time: number | null = 10, tags = ["meal"]) => ({
    title,
    id: title,
    ingredients: names.map((name) => ({ name, quantity: 1, unit: "count" })),
    tags,
    allergens: [],
    calories: null,
    protein: null,
    carbs: null,
    fat: null,
    fiber: null,
    servings: 1,
    cookMinutes: time,
  });
  const run = async (
    content: string,
    pantry: ReturnType<typeof item>[],
    recipes: CatalogRecipe[]
  ) => {
    const fallback = jest.fn(async function* () {
      yield { type: "finish" as const, text: "cloud" };
    });
    const agent = new LocalCookingAgent(
      {
        ...data,
        listPantry: async () => pantry,
        listRecipes: async () => ({ recipes, truncated: false }),
        getDietProfile: async () => ({ ...(await data.getDietProfile()), allergens: ["peanut"] }),
      },
      { kind: "nebius", stream: fallback }
    );
    const events = [];
    for await (const event of agent.stream({ messages: [{ id: "u", role: "user", content }] }))
      events.push(event);
    expect(fallback).not.toHaveBeenCalled();
    expect(events.at(-1)?.type).toBe("finish");
    return events.find((event) => event.type === "tool-result")?.output;
  };
  it("keeps the full pantry match but requires a current use-soon ingredient before limiting results", async () => {
    const date = (day: number) => {
      const d = new Date();
      d.setDate(d.getDate() + day);
      d.setHours(0, 0, 0, 0);
      return d.toISOString();
    };
    const pantry = [
      item("spinach", date(0)),
      item("carrot", date(3)),
      item("milk", date(-1)),
      item("pear", date(4)),
      item("rice"),
      item("onion", date(0), 0),
    ];
    const recipes = [
      ...Array.from({ length: 6 }, (_, n) => recipe("A" + n, ["rice"])),
      recipe("Rice bowl", ["spinach", "rice"]),
      recipe("Soup", ["carrot", "milk"]),
      recipe("Pear", ["pear"]),
      recipe("Milk", ["milk"]),
      recipe("Onions", ["onion"]),
    ];
    expect(await run(expiry, pantry, recipes)).toMatchObject({
      recipes: [
        { title: "Rice bowl", missing: [] },
        { title: "Soup", missing: ["milk"] },
      ],
    });
    expect(await run(expiry, [item("rice")], recipes)).toMatchObject({ recipes: [] });
  });
  it("requires a timed meal within 30 minutes and keeps the existing diet filter", async () => {
    const recipes = [
      recipe("Fast", ["rice"], 30),
      recipe("Unknown", ["rice"], null),
      recipe("Zero", ["rice"], 0),
      recipe("Slow", ["rice"], 31),
      recipe("Drink", ["rice"], 10, ["drink"]),
      recipe("Dessert", ["rice"], 5, ["dessert"]),
      { ...recipe("Allergen", ["rice"]), allergens: ["peanut"] },
      { ...recipe("Prep", ["rice"], 20), prepMinutes: 15 },
    ];
    expect(await run(quick, [item("rice")], recipes)).toMatchObject({
      recipes: [{ title: "Fast" }],
    });
  });
});

it("accepts a single punctuated Apple label but rejects instructions and multi-label answers", async () => {
  const query = "Any supper ideas from these ingredients?";
  expect(await readIntent(query, async () => "recipes.")).toBe("recipes");
  expect(await readIntent(query, async () => " Diet.\n")).toBe("diet");
  for (const bad of [
    "recipes. remove salt",
    "recipes, pantry",
    "add",
    "other",
    "Here are recipes.",
  ]) {
    expect(await readIntent(query, async () => bad)).toBeNull();
  }
  const model = jest.fn(async () => "pantry.");
  expect(await readIntent("add two eggs", model)).toBeNull();
  expect(model).not.toHaveBeenCalled();
});
