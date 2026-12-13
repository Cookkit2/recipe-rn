/**
 * Host-side Nebius and Supabase stand-ins for the Detox assistant scenario.
 *
 * Binds the fixed ports baked into the E2E bundle (see scripts/e2e-ios-env.sh).
 * Reuses the Tier A HTTP fixtures. Stays in the foreground until the process
 * is killed.
 */
import {
  E2E_NEBIUS_PORT,
  E2E_SUPABASE_PORT,
  E2E_USER_ID,
  e2eNebiusBaseURL,
  e2eSupabaseURL,
} from "../lib/agent/testing/e2e-contract";
import { startOpenAICompatibleServer } from "../lib/agent/testing/openai-compatible-server";
import { startPostgrestFixture } from "../lib/agent/testing/postgrest-fixture";

async function main(): Promise<void> {
  const recipeId = "22222222-2222-4222-8222-222222222223";
  const database = await startPostgrestFixture(
    {
      baseIngredients: [{ id: "base-eggs", name: "eggs" }],
      recipes: [
        {
          id: recipeId,
          title: "Egg rice",
          description: "Eggs and rice for two.",
          tags: ["meal"],
          allergens: ["eggs"],
          calories: null,
          protein: null,
          fat: null,
          carbs: null,
          fiber: null,
          servings: 2,
          cook_minutes: 10,
          prep_minutes: 5,
          difficulty_stars: 1,
        },
      ],
      steps: [
        {
          id: "step-egg-rice",
          recipe_id: recipeId,
          step: 1,
          title: "Cook together",
          description: "Stir the eggs into the cooked rice and cook through.",
        },
      ],
      pivots: [
        { recipe_id: recipeId, name: "eggs", quantity: 2, unit: "count" },
        { recipe_id: recipeId, name: "Rice", quantity: 100, unit: "g" },
      ],
    },
    { port: E2E_SUPABASE_PORT }
  );
  const model = await startOpenAICompatibleServer({
    port: E2E_NEBIUS_PORT,
    script: ({ body }) => {
      if (
        body.messages?.some((message) => String(message.content).includes("COOKKIT_REQUEST_ROUTER"))
      ) {
        return {
          textDeltas: [
            JSON.stringify({
              status: "ready",
              steps: [
                { id: "add-eggs", intent: "add_ingredient", request: "Add 6 eggs to my pantry." },
              ],
            }),
          ],
        };
      }
      const hasToolResult = body.messages?.some((message) => message.role === "tool");
      if (!hasToolResult) {
        return {
          toolCalls: [
            {
              id: "call_add_eggs",
              name: "manage_ingredients",
              arguments: { action: "add", name: "eggs", quantity: 6, unit: "count" },
            },
          ],
        };
      }
      return { textDeltas: ["Added ", "eggs to your pantry."] };
    },
  });

  console.log(
    `[e2e-fixtures] ready user=${E2E_USER_ID} nebius=${e2eNebiusBaseURL(E2E_NEBIUS_PORT)} supabase=${e2eSupabaseURL(E2E_SUPABASE_PORT)}`
  );
  console.log("[e2e-fixtures] ready");

  const shutdown = async () => {
    await model.close();
    await database.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
  await new Promise(() => {});
}

main().catch((error: unknown) => {
  console.error("[e2e-fixtures] failed", error);
  process.exitCode = 1;
});
