import type Anthropic from "@anthropic-ai/sdk";
import type { AgentEvent, ProviderId, Usage } from "@neobot/protocol";

/**
 * The session history is kept in Anthropic Messages format. Thinking blocks are
 * bound to the exact prefix that produced them, so history is append-only and
 * assistant content goes back to the API unchanged. Adapters for other
 * providers translate to and from this format.
 */
export type Message = Anthropic.Beta.BetaMessageParam;
export type ContentBlock = Anthropic.Beta.BetaContentBlock;
export type ToolResultBlock = Anthropic.Beta.BetaToolResultBlockParam;

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ModelTurnRequest {
  system: string;
  tools: ToolSpec[];
  messages: Message[];
  /** Stable per session, so providers that route by a cache key can reuse the cached prefix. */
  cacheKey?: string;
  signal?: AbortSignal;
  onEvent: (event: AgentEvent) => void;
}

export interface ModelTurn {
  content: ContentBlock[];
  stopReason: Anthropic.Beta.BetaStopReason | null;
  usage: Usage;
  refusalCategory?: string | null;
}

/** What a model costs, in US dollars per million tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ModelClient {
  readonly provider: ProviderId;
  readonly name: string;
  /** Tokens the model's context holds, when the client knows. */
  readonly contextWindow?: number;
  /** The provider's list price, when the client knows it; a gateway may charge otherwise. */
  readonly price?: ModelPrice;
  turn(request: ModelTurnRequest): Promise<ModelTurn>;
}
