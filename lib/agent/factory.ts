import { LocalCookingAgent } from "./LocalCookingAgent";
import { AgentUnavailableError, type AgentKind, type CookingAgent } from "./types";
import { NebiusCookingAgent, type NebiusCookingAgentOptions } from "./NebiusCookingAgent";

export interface CreateCookingAgentOptions extends Partial<NebiusCookingAgentOptions> {
  kind?: AgentKind;
}

/**
 * Picks the cooking agent implementation.
 * Local agents only receive read-only data methods.
 */
export function createCookingAgent(options: CreateCookingAgentOptions = {}): CookingAgent {
  const kind = options.kind ?? "nebius";
  switch (kind) {
    case "nebius": {
      if (!options.data) {
        throw new AgentUnavailableError("The Nebius cooking agent needs a pantry data client.");
      }
      return new NebiusCookingAgent({
        data: options.data,
        ...(options.config ? { config: options.config } : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
        ...(options.streamTurn ? { streamTurn: options.streamTurn } : {}),
      });
    }
    case "local":
      if (!options.data)
        throw new AgentUnavailableError("Local cooking needs an offline data client.");
      return new LocalCookingAgent(options.data);
    default: {
      const unknownKind: never = kind;
      throw new AgentUnavailableError(`Unknown cooking agent: ${String(unknownKind)}`);
    }
  }
}
