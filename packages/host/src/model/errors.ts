import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { RunError } from "@neobot/protocol";
import type { ModelTurnRequest } from "./types";

type ApiError = InstanceType<typeof Anthropic.APIError> | InstanceType<typeof OpenAI.APIError>;

/**
 * A one-line explanation of a failed model call, for people rather than logs.
 * `credentialsHint` says where this client's user fixes their credentials.
 */
export function describeModelError(
  err: unknown,
  credentialsHint = "Set ANTHROPIC_API_KEY or run `ant auth login`.",
): string {
  if (err instanceof Anthropic.AuthenticationError || err instanceof OpenAI.AuthenticationError) {
    return `The API rejected the key. ${credentialsHint}`;
  }
  // @anthropic-ai/sdk 1.x throws a plain Error, not a typed one, when it finds no credentials at all.
  if (!(err instanceof Anthropic.APIError) && err instanceof Error && err.message.startsWith("Could not resolve authentication")) {
    return `No Anthropic credentials found. ${credentialsHint}`;
  }
  if (err instanceof Anthropic.PermissionDeniedError || err instanceof OpenAI.PermissionDeniedError) {
    return `The API refused this request: ${apiMessage(err)}`;
  }
  if (err instanceof Anthropic.RateLimitError || err instanceof OpenAI.RateLimitError) {
    return `Rate limited by the API; wait a moment and try again. (${apiMessage(err)})`;
  }
  if (err instanceof Anthropic.APIConnectionError || err instanceof OpenAI.APIConnectionError) {
    return `Could not reach the API: ${err.message}`;
  }
  if (err instanceof Anthropic.APIError || err instanceof OpenAI.APIError) {
    return `API error ${err.status ?? ""}: ${apiMessage(err)}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Thrown when a session's provider has no saved key. */
export class MissingKeyError extends Error {}

/** A failed run as a kind a client can phrase in its own language, plus the provider's own words. */
export function classifyModelError(err: unknown): RunError {
  const detail = err instanceof Anthropic.APIError || err instanceof OpenAI.APIError ? apiMessage(err) : errorText(err);
  if (err instanceof MissingKeyError) return { kind: "no_key", detail };
  if (err instanceof Anthropic.AuthenticationError || err instanceof OpenAI.AuthenticationError) return { kind: "auth", detail };
  if (err instanceof Anthropic.PermissionDeniedError || err instanceof OpenAI.PermissionDeniedError) {
    return { kind: "forbidden", detail };
  }
  if (err instanceof Anthropic.RateLimitError || err instanceof OpenAI.RateLimitError) return { kind: "rate_limit", detail };
  if (err instanceof Anthropic.APIConnectionError || err instanceof OpenAI.APIConnectionError) {
    return { kind: "connection", detail };
  }
  if (err instanceof Anthropic.APIError || err instanceof OpenAI.APIError) {
    return { kind: "api", detail: `${err.status ?? ""} ${detail}`.trim() };
  }
  return { kind: "other", detail };
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The provider's own error text when the body has one, rather than the SDK's summary. */
export function apiMessage(err: ApiError): string {
  const body = err.error as { error?: { message?: unknown }; message?: unknown } | undefined;
  const message = body?.error?.message ?? body?.message;
  return typeof message === "string" && message !== "" ? message : err.message;
}

/**
 * The provider read the request and would not take it as written: a field it does not know, a
 * file it cannot open, a body that is too large. Sending the same request again cannot help.
 */
export function isRejectedRequest(err: unknown): boolean {
  if (!(err instanceof Anthropic.APIError || err instanceof OpenAI.APIError)) return false;
  return err.status === 400 || err.status === 413 || err.status === 415 || err.status === 422;
}

/**
 * The request was refused for being longer than the model's context. Providers word this
 * differently and few give it a code of its own, so the message is what tells.
 */
export function isContextOverflow(err: unknown): boolean {
  if (!isRejectedRequest(err)) return false;
  const api = err as ApiError;
  const code = (api.error as { error?: { code?: unknown }; code?: unknown } | undefined) ?? {};
  if (code.error?.code === "context_length_exceeded" || code.code === "context_length_exceeded") return true;
  if (api.status === 413) return true;
  return /context (length|window|size)|prompt is too long|too many (input )?tokens|maximum context|exceeds? .{0,40}(token|context)|reduce the length|input is too long/i.test(
    apiMessage(api),
  );
}

/**
 * Anthropic refused the history because a thinking block in it was made for other tools or
 * earlier messages than it now follows, as after an update that changed a tool. The same
 * request fails every time; a conversation started again from a summary carries no such block.
 */
export function isStaleThinking(err: unknown): boolean {
  return err instanceof Anthropic.APIError && err.status === 400 && /bound to a different conversation/i.test(apiMessage(err));
}

export function isUserAbort(err: unknown): boolean {
  return err instanceof Anthropic.APIUserAbortError || err instanceof OpenAI.APIUserAbortError;
}

/** The provider answered, but with a failure it reported itself. Only a `retryable` one is worth sending again. */
export class ModelResponseError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
  }
}

/** One wait per retry. */
export const STREAM_RETRY_DELAYS_MS: readonly number[] = [2_000, 4_000, 8_000];

/**
 * Runs one streamed model call, retrying when the stream breaks: a dropped connection, a
 * stream that ends early or carries JSON the SDK cannot parse, or an error the service sends
 * inside a stream it had already started. Errors returned as an HTTP status (auth, rate
 * limit, bad request, 5xx) are not retried here; the SDKs already retried those they should.
 */
export async function retryStream<T>(
  request: ModelTurnRequest,
  attempt: () => Promise<T>,
  delaysMs: readonly number[] = STREAM_RETRY_DELAYS_MS,
): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt();
    } catch (err) {
      const delay = delaysMs[n];
      if (request.signal?.aborted || delay === undefined || !isRetryableStreamFailure(err)) throw err;
      request.onEvent({ type: "notice", code: "stream_retry", message: "The response stream broke off; retrying this step." });
      await sleep(delay, request.signal);
      if (request.signal?.aborted) throw err;
    }
  }
}

function isRetryableStreamFailure(err: unknown): boolean {
  if (isUserAbort(err)) return false;
  if (err instanceof ModelResponseError) return err.retryable;
  if (err instanceof Anthropic.APIConnectionError || err instanceof OpenAI.APIConnectionError) return true;
  // openai 7.57 and @anthropic-ai/sdk 1.14 throw an APIError with no status for an error event
  // inside a stream that began with HTTP 200, such as a gateway's "upstream unavailable".
  if (err instanceof Anthropic.APIError || err instanceof OpenAI.APIError) return err.status === undefined;
  return true;
}

function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
