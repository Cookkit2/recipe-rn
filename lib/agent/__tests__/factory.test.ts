import { LocalCookingAgent, readIntent } from "../LocalCookingAgent";
import { createCookingAgent } from "../factory";
import { NebiusCookingAgent } from "../NebiusCookingAgent";
import { AgentUnavailableError } from "../types";
import type { CookingDataClient } from "../tools/planning";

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
