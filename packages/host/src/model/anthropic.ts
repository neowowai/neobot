import Anthropic from "@anthropic-ai/sdk";
import { DEFAULT_EFFORT, type Effort, type KeyCheck, type Usage } from "@neobot/protocol";
import { apiMessage, describeModelError, retryStream } from "./errors";
import type { ModelClient, ModelPrice, ModelTurn, ModelTurnRequest } from "./types";

export interface AnthropicModelOptions {
  model?: string;
  effort?: Effort;
  maxTokens?: number;
  /** Used when no `client` is given; otherwise the SDK's own lookup (ANTHROPIC_BASE_URL, profile) applies. */
  baseURL?: string;
  client?: Anthropic;
}

export const DEFAULT_MODEL = "claude-opus-5-5";
const DEFAULT_MAX_TOKENS = 64_000;

/**
 * `server-side-fallback`: a safety-classifier refusal is retried on the model Anthropic
 * recommends for that category instead of ending the turn.
 * `thinking-display-updates`: the model's notes between tool calls arrive as short
 * thinking summaries, which the UI shows as progress.
 */
const BETAS: Anthropic.Beta.AnthropicBeta[] = ["server-side-fallback-2026-07-01", "thinking-display-updates-2026-08-18"];

/**
 * Context windows from Anthropic's model table as of December 2026. A model missing here, such
 * as one a gateway names its own way, is left to the user's setting or the default.
 */
const CONTEXT_WINDOWS: readonly [RegExp, number][] = [
  [/^claude-haiku-4-5/, 200_000],
  [/^claude-(fable|mythos)-5(-[12])?$/, 1_000_000],
  [/^claude-opus-(5-5|5|4-8|4-7|4-6)$/, 1_000_000],
  [/^claude-sonnet-(5-5|5|4-6)$/, 1_000_000],
  [/^claude-haiku-5-5$/, 1_000_000],
];

/**
 * List prices from Anthropic's model descriptions as of December 2026, in dollars per million
 * tokens: input, output, cache read. A cache write that lasts five minutes, the kind these
 * requests make, costs 1.25 times the input price. Models priced by prompt size, and those
 * whose price that page does not give, are left out rather than guessed.
 */
const PRICES: readonly [RegExp, number, number, number][] = [
  [/^claude-(fable|mythos)-5-2$/, 8, 40, 0.2],
  [/^claude-(fable|mythos)-5-1$/, 10, 50, 0.25],
  [/^claude-(fable|mythos)-5$/, 10, 50, 1],
  [/^claude-opus-5-5$/, 4, 20, 0.2],
  [/^claude-opus-(5|4-8)$/, 5, 25, 0.5],
  [/^claude-sonnet-5-5$/, 2, 10, 0.1],
  [/^claude-sonnet-5$/, 2, 10, 0.2],
];

export function anthropicContextWindow(model: string): number | undefined {
  return CONTEXT_WINDOWS.find(([id]) => id.test(model))?.[1];
}

export function anthropicPrice(model: string): ModelPrice | undefined {
  const found = PRICES.find(([id]) => id.test(model));
  if (!found) return undefined;
  const [, input, output, cacheRead] = found;
  return { input, output, cacheRead, cacheWrite: input * 1.25 };
}

export class AnthropicModel implements ModelClient {
  readonly provider = "anthropic";
  readonly name: string;
  readonly contextWindow: number | undefined;
  readonly price: ModelPrice | undefined;
  private readonly client: Anthropic;

  constructor(private readonly options: AnthropicModelOptions = {}) {
    this.client = options.client ?? new Anthropic(options.baseURL ? { baseURL: options.baseURL } : {});
    this.name = options.model ?? DEFAULT_MODEL;
    this.contextWindow = anthropicContextWindow(this.name);
    this.price = anthropicPrice(this.name);
  }

  turn(request: ModelTurnRequest): Promise<ModelTurn> {
    return retryStream(request, () => this.streamTurn(request));
  }

  private async streamTurn(request: ModelTurnRequest): Promise<ModelTurn> {
    const stream = this.client.beta.messages.stream(
      {
        model: this.name,
        max_tokens: this.options.maxTokens ?? DEFAULT_MAX_TOKENS,
        betas: BETAS,
        fallbacks: "default",
        thinking: { type: "adaptive", display: "updates" },
        output_config: { effort: this.options.effort ?? DEFAULT_EFFORT },
        cache_control: { type: "ephemeral" },
        system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
        tools: request.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          input_schema: tool.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
          eager_input_streaming: true,
        })),
        messages: request.messages,
      },
      { signal: request.signal },
    );

    for await (const event of stream) {
      if (event.type !== "content_block_delta") continue;
      if (event.delta.type === "text_delta") request.onEvent({ type: "text_delta", text: event.delta.text });
      if (event.delta.type === "thinking_delta") request.onEvent({ type: "progress_delta", text: event.delta.thinking });
    }
    const message = await stream.finalMessage();
    return {
      content: message.content,
      stopReason: message.stop_reason,
      usage: toUsage(message.usage),
      refusalCategory: message.stop_details?.category ?? null,
    };
  }
}

export interface AnthropicKeyCheckOptions {
  apiKey: string;
  baseURL?: string | null;
  model: string;
}

/** Looks up the model with the key: proves the key, the endpoint and model access without spending tokens. */
export async function checkAnthropicKey(options: AnthropicKeyCheckOptions): Promise<KeyCheck> {
  const client = new Anthropic({
    apiKey: options.apiKey,
    baseURL: options.baseURL ?? undefined,
    maxRetries: 1,
    timeout: 20_000,
  });
  try {
    await client.models.retrieve(options.model);
    return { ok: true, code: "ok" };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false, code: "rejected" };
    if (err instanceof Anthropic.PermissionDeniedError) return { ok: false, code: "forbidden", detail: apiMessage(err) };
    if (err instanceof Anthropic.NotFoundError) return { ok: false, code: "model_unavailable", detail: options.model };
    if (err instanceof Anthropic.APIConnectionError) {
      return { ok: false, code: "unreachable", detail: options.baseURL ?? "api.anthropic.com" };
    }
    return { ok: false, code: "error", detail: describeModelError(err, "") };
  }
}

function toUsage(usage: Anthropic.Beta.BetaUsage): Usage {
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    cacheWriteTokens: usage.cache_creation_input_tokens ?? 0,
  };
}
