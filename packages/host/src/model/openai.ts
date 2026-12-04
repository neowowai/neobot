import { randomUUID } from "node:crypto";
import { DEFAULT_EFFORT, type Effort, type KeyCheck, type ProviderId, type Usage } from "@neobot/protocol";
import OpenAI from "openai";
import { apiMessage, describeModelError, ModelResponseError, retryStream } from "./errors";
import type { ContentBlock, Message, ModelClient, ModelTurn, ModelTurnRequest, ToolResultBlock } from "./types";

type OpenAIProvider = Extract<ProviderId, "openai" | "openai-compatible" | "gateway">;
type ResponseInputItem = OpenAI.Responses.ResponseInputItem;
type ChatMessage = OpenAI.Chat.ChatCompletionMessageParam;

export interface OpenAIModelOptions {
  model: string;
  client: OpenAI;
  effort?: Effort;
}

export interface OpenAIClientOptions {
  apiKey: string;
  baseURL?: string | null;
  maxRetries?: number;
  timeout?: number;
  /** Makes every request instead of the global fetch: a gateway's client signs them in this way. */
  fetch?: typeof fetch;
}

export function openAIClient(options: OpenAIClientOptions): OpenAI {
  return new OpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL ?? undefined,
    // Without these the SDK would read OPENAI_ORG_ID / OPENAI_PROJECT_ID and send them to any endpoint.
    organization: null,
    project: null,
    maxRetries: options.maxRetries,
    timeout: options.timeout,
    ...(options.fetch && { fetch: options.fetch }),
  });
}

/**
 * OpenAI's Responses API. Reasoning items come back encrypted (`store: false`) and are kept in
 * the history as thinking blocks, so later turns carry the model's earlier reasoning.
 */
export class OpenAIResponsesModel implements ModelClient {
  readonly provider = "openai";
  private readonly reasoning = new ReasoningSettings();
  private readonly images = new ImageSettings();

  constructor(private readonly options: OpenAIModelOptions) {}

  get name(): string {
    return this.options.model;
  }

  turn(request: ModelTurnRequest): Promise<ModelTurn> {
    return this.reasoning.turn(this.name, request, () => this.images.turn(this.name, request, () => this.streamTurn(request)));
  }

  private async streamTurn(request: ModelTurnRequest): Promise<ModelTurn> {
    const stream = await this.options.client.responses.create(
      {
        model: this.options.model,
        instructions: request.system,
        input: toResponsesInput(request.messages, this.images.enabled),
        tools: request.tools.map((tool) => ({
          type: "function" as const,
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
          strict: false,
        })),
        parallel_tool_calls: true,
        store: false,
        stream: true,
        ...(this.reasoning.enabled
          ? {
              reasoning: { effort: this.options.effort ?? DEFAULT_EFFORT, summary: "auto" as const },
              include: ["reasoning.encrypted_content" as const],
            }
          : {}),
        ...(request.cacheKey ? { prompt_cache_key: request.cacheKey } : {}),
      },
      { signal: request.signal },
    );

    let final: OpenAI.Responses.Response | null = null;
    for await (const event of stream) {
      switch (event.type) {
        case "response.output_text.delta":
        case "response.refusal.delta":
          request.onEvent({ type: "text_delta", text: event.delta });
          break;
        case "response.reasoning_summary_text.delta":
          request.onEvent({ type: "progress_delta", text: event.delta });
          break;
        case "response.reasoning_summary_part.added":
          request.onEvent({ type: "progress_delta", text: "\n" });
          break;
        case "response.completed":
        case "response.incomplete":
        case "response.failed":
          final = event.response;
          break;
        case "error":
          throw new ModelResponseError(event.message);
      }
    }
    if (!final) throw new Error("The response stream ended before the response was complete.");
    if (final.status === "failed") {
      throw new ModelResponseError(final.error?.message ?? "The model failed to respond.", final.error?.code === "server_error");
    }
    return fromResponse(final);
  }
}

/** Any Chat Completions endpoint: DeepSeek, Qwen, Kimi, OpenRouter, vLLM, a company gateway… */
export class OpenAIChatModel implements ModelClient {
  readonly provider = "openai-compatible";
  private readonly reasoning = new ReasoningSettings();
  private readonly images = new ImageSettings();

  constructor(private readonly options: OpenAIModelOptions) {}

  get name(): string {
    return this.options.model;
  }

  turn(request: ModelTurnRequest): Promise<ModelTurn> {
    return this.reasoning.turn(this.name, request, () => this.images.turn(this.name, request, () => this.streamTurn(request)));
  }

  private async streamTurn(request: ModelTurnRequest): Promise<ModelTurn> {
    const stream = await this.options.client.chat.completions.create(
      {
        model: this.options.model,
        messages: toChatMessages(request.system, request.messages, this.images.enabled),
        tools: request.tools.map((tool) => ({
          type: "function" as const,
          function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
        })),
        stream: true,
        stream_options: { include_usage: true },
        // Without it, OpenAI's reasoning models run at their own default effort, which for some is none.
        ...(this.reasoning.enabled ? { reasoning_effort: this.options.effort ?? DEFAULT_EFFORT } : {}),
      },
      { signal: request.signal },
    );

    let text = "";
    const calls = new Map<number, { id: string; name: string; arguments: string }>();
    let finish: string | null = null;
    let usage: OpenAI.Completions.CompletionUsage | null = null;
    for await (const chunk of stream) {
      if (chunk.usage) usage = chunk.usage;
      for (const choice of chunk.choices ?? []) {
        const delta = choice.delta ?? {};
        // Not part of the OpenAI schema: DeepSeek, Qwen and Kimi stream their reasoning here.
        const extra = delta as { reasoning_content?: unknown; reasoning?: unknown };
        const reasoning = extra.reasoning_content ?? extra.reasoning;
        if (typeof reasoning === "string" && reasoning !== "") request.onEvent({ type: "progress_delta", text: reasoning });
        if (delta.content) {
          text += delta.content;
          request.onEvent({ type: "text_delta", text: delta.content });
        }
        for (const call of delta.tool_calls ?? []) {
          const slot = calls.get(call.index) ?? { id: "", name: "", arguments: "" };
          if (call.id) slot.id = call.id;
          if (call.function?.name && slot.name === "") slot.name = call.function.name;
          if (call.function?.arguments) slot.arguments += call.function.arguments;
          calls.set(call.index, slot);
        }
        if (choice.finish_reason) finish = choice.finish_reason;
      }
    }
    if (finish === null) throw new Error("The response stream ended before the model finished.");

    const content: ContentBlock[] = [];
    if (text !== "") content.push(textBlock(text));
    for (const [, call] of [...calls].sort(([a], [b]) => a - b)) {
      content.push(toolUseBlock(call.id || `call_${randomUUID()}`, call.name, parseArguments(call.arguments)));
    }
    const stopReason =
      finish === "length" ? "max_tokens" : finish === "content_filter" ? "refusal" : calls.size > 0 ? "tool_use" : "end_turn";
    return { content, stopReason, usage: chatUsage(usage) };
  }
}

const OPENAI_CHAT_MODEL = /^(gpt-|o\d|chatgpt-|codex)/;
const OPENAI_NOT_CHAT = /(audio|realtime|tts|transcribe|image|embedding|moderation|search|instruct|dall-e|whisper)/;
/** Narrower for other services, whose chat model names may contain words like "search". */
const SURELY_NOT_CHAT = /(embedding|image|tts|whisper|dall-e|moderation|rerank)/;

/** Model ids the key can use, newest first, without models that cannot chat. */
export async function listOpenAIModels(client: OpenAI, provider: OpenAIProvider): Promise<string[]> {
  const models: OpenAI.Models.Model[] = [];
  for await (const model of client.models.list()) models.push(model);
  const usable =
    provider === "openai"
      ? models.filter((m) => OPENAI_CHAT_MODEL.test(m.id) && !OPENAI_NOT_CHAT.test(m.id))
      : models.filter((m) => !SURELY_NOT_CHAT.test(m.id));
  return usable.sort((a, b) => (b.created ?? 0) - (a.created ?? 0) || a.id.localeCompare(b.id)).map((m) => m.id);
}

export interface OpenAIKeyCheckOptions extends OpenAIClientOptions {
  provider: OpenAIProvider;
  model: string;
}

/** Lists the endpoint's models with the key: proves the key and the endpoint without spending tokens. */
export async function checkOpenAIKey(options: OpenAIKeyCheckOptions): Promise<KeyCheck> {
  if (options.provider === "openai-compatible" && !options.baseURL) return { ok: false, code: "need_base_url" };
  const client = openAIClient({ apiKey: options.apiKey, baseURL: options.baseURL, fetch: options.fetch, maxRetries: 1, timeout: 20_000 });
  try {
    const models = await listOpenAIModels(client, options.provider);
    if (options.model !== "" && models.length > 0 && !models.includes(options.model)) {
      return { ok: false, code: "model_unavailable", detail: options.model, models };
    }
    return { ok: true, code: "ok", models };
  } catch (err) {
    if (err instanceof OpenAI.AuthenticationError) return { ok: false, code: "rejected" };
    if (err instanceof OpenAI.PermissionDeniedError) return { ok: false, code: "forbidden", detail: apiMessage(err) };
    if (err instanceof OpenAI.NotFoundError) return { ok: false, code: "no_model_list" };
    if (err instanceof OpenAI.APIConnectionError) {
      return { ok: false, code: "unreachable", detail: options.baseURL ?? "api.openai.com" };
    }
    return { ok: false, code: "error", detail: describeModelError(err, "") };
  }
}

/**
 * OpenAI-style endpoints serve under `/v1`; a bare host such as `https://gateway.example.com`
 * almost always means `https://gateway.example.com/v1`.
 */
export function normalizeOpenAIBaseURL(url: string | null): string | null {
  if (url === null) return null;
  const parsed = new URL(url);
  if (parsed.pathname === "/" || parsed.pathname === "") parsed.pathname = "/v1";
  return parsed.toString().replace(/\/+$/, "");
}

function toResponsesInput(messages: readonly Message[], withImages: boolean): ResponseInputItem[] {
  const input: ResponseInputItem[] = [];
  for (const message of messages) {
    const blocks = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : (message.content ?? []);
    if (message.role === "user") {
      const parts: OpenAI.Responses.ResponseInputContent[] = [];
      for (const block of blocks) {
        if (block.type === "tool_result") {
          const images = withImages ? toolResultImages(block) : [];
          const text = toolResultText(block, withImages);
          input.push({
            type: "function_call_output",
            call_id: block.tool_use_id,
            output:
              images.length === 0
                ? text
                : [{ type: "input_text", text }, ...images.map((image_url) => ({ type: "input_image" as const, image_url }))],
          });
        } else if (block.type === "text") {
          parts.push({ type: "input_text", text: block.text });
        } else if (block.type === "image") {
          const url = imageURL(block);
          if (url && withImages) parts.push({ type: "input_image", image_url: url, detail: "auto" });
          else if (url) parts.push({ type: "input_text", text: IMAGE_LEFT_OUT });
        } else if (block.type === "document") {
          const pdf = pdfFile(block);
          if (pdf) parts.push({ type: "input_file", filename: pdf.filename, file_data: pdf.url });
        }
      }
      if (parts.length > 0) input.push({ role: "user", content: parts });
      continue;
    }
    for (const block of blocks) {
      if (block.type === "text" && block.text !== "") {
        input.push({ role: "assistant", content: block.text });
      } else if (block.type === "tool_use") {
        input.push({ type: "function_call", call_id: block.id, name: block.name, arguments: JSON.stringify(block.input) });
      } else if (block.type === "thinking") {
        const reasoning = decodeReasoning(block.signature);
        if (reasoning) input.push(reasoning);
      }
    }
  }
  return input;
}

function toChatMessages(system: string, messages: readonly Message[], withImages: boolean): ChatMessage[] {
  const out: ChatMessage[] = [{ role: "system", content: system }];
  for (const message of messages) {
    const blocks = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : (message.content ?? []);
    if (message.role === "user") {
      const texts: string[] = [];
      // Chat Completions tool messages hold text only, so a tool's pictures follow in a user message.
      const pictures: OpenAI.Chat.ChatCompletionContentPart[] = [];
      const attached: OpenAI.Chat.ChatCompletionContentPart[] = [];
      const files: OpenAI.Chat.ChatCompletionContentPart[] = [];
      for (const block of blocks) {
        if (block.type === "tool_result") {
          out.push({ role: "tool", tool_call_id: block.tool_use_id, content: toolResultText(block, withImages) });
          const images = withImages ? toolResultImages(block) : [];
          if (images.length > 0) pictures.push({ type: "text", text: `Picture returned by tool call ${block.tool_use_id}:` });
          for (const url of images) pictures.push({ type: "image_url", image_url: { url } });
        } else if (block.type === "text") {
          texts.push(block.text);
        } else if (block.type === "image") {
          const url = imageURL(block);
          if (url && withImages) attached.push({ type: "image_url", image_url: { url } });
          else if (url) texts.push(IMAGE_LEFT_OUT);
        } else if (block.type === "document") {
          const pdf = pdfFile(block);
          if (pdf) files.push({ type: "file", file: { filename: pdf.filename, file_data: pdf.url } });
        }
      }
      if (pictures.length + attached.length + files.length > 0) {
        const words = texts.length > 0 ? [{ type: "text" as const, text: texts.join("\n\n") }] : [];
        out.push({ role: "user", content: [...pictures, ...files, ...words, ...attached] });
      } else if (texts.length > 0) {
        out.push({ role: "user", content: texts.join("\n\n") });
      }
      continue;
    }
    const text = blocks.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const toolCalls = blocks.flatMap((b) =>
      b.type === "tool_use"
        ? [{ id: b.id, type: "function" as const, function: { name: b.name, arguments: JSON.stringify(b.input) } }]
        : [],
    );
    out.push(
      toolCalls.length > 0 ? { role: "assistant", content: text || null, tool_calls: toolCalls } : { role: "assistant", content: text },
    );
  }
  return out;
}

function fromResponse(response: OpenAI.Responses.Response): ModelTurn {
  const content: ContentBlock[] = [];
  let refused = false;
  let toolCalls = 0;
  for (const item of response.output) {
    if (item.type === "reasoning") {
      content.push(reasoningBlock(item));
    } else if (item.type === "message") {
      for (const part of item.content) {
        if (part.type === "output_text") content.push(textBlock(part.text));
        else if (part.type === "refusal") {
          refused = true;
          content.push(textBlock(part.refusal));
        }
      }
    } else if (item.type === "function_call") {
      toolCalls++;
      content.push(toolUseBlock(item.call_id, item.name, parseArguments(item.arguments)));
    }
  }
  let stopReason: ModelTurn["stopReason"];
  if (response.status === "incomplete") {
    stopReason = response.incomplete_details?.reason === "content_filter" ? "refusal" : "max_tokens";
  } else {
    stopReason = refused ? "refusal" : toolCalls > 0 ? "tool_use" : "end_turn";
  }
  const usage = response.usage;
  const cached = usage?.input_tokens_details?.cached_tokens ?? 0;
  return {
    content,
    stopReason,
    usage: {
      inputTokens: (usage?.input_tokens ?? 0) - cached,
      outputTokens: usage?.output_tokens ?? 0,
      cacheReadTokens: cached,
      cacheWriteTokens: 0,
    },
  };
}

/**
 * The history is kept in Anthropic's format, so an OpenAI reasoning item travels in a thinking
 * block: the summary as its text, and what the API needs back in its signature.
 */
const REASONING_PREFIX = "openai-reasoning:";

function reasoningBlock(item: OpenAI.Responses.ResponseReasoningItem): ContentBlock {
  const saved = { id: item.id, summary: item.summary, encrypted_content: item.encrypted_content ?? null };
  return {
    type: "thinking",
    thinking: item.summary.map((s) => s.text).join("\n\n"),
    signature: `${REASONING_PREFIX}${JSON.stringify(saved)}`,
  } as ContentBlock;
}

function decodeReasoning(signature: string): OpenAI.Responses.ResponseReasoningItem | null {
  if (!signature.startsWith(REASONING_PREFIX)) return null;
  try {
    const saved = JSON.parse(signature.slice(REASONING_PREFIX.length)) as {
      id: string;
      summary: OpenAI.Responses.ResponseReasoningItem.Summary[];
      encrypted_content: string | null;
    };
    // With store: false the API can only use reasoning it gets back in full.
    if (!saved.encrypted_content) return null;
    return { type: "reasoning", id: saved.id, summary: saved.summary, encrypted_content: saved.encrypted_content };
  } catch {
    return null;
  }
}

function textBlock(text: string): ContentBlock {
  return { type: "text", text, citations: null } as ContentBlock;
}

function toolUseBlock(id: string, name: string, input: unknown): ContentBlock {
  return { type: "tool_use", id, name, input } as ContentBlock;
}

/** Unparseable arguments still reach the agent, which reports them to the model as invalid input. */
function parseArguments(raw: string): unknown {
  if (raw.trim() === "") return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { INVALID_JSON: raw };
  }
}

const IMAGE_LEFT_OUT = "[A picture came with this but was left out: this model does not accept images.]";

/** OpenAI has no error flag on tool output, so failures say so in the text. */
function toolResultText(block: ToolResultBlock, withImages: boolean): string {
  const content = block.content;
  let text = typeof content === "string" ? content : (content ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
  if (!withImages && toolResultImages(block).length > 0) text = `${text}\n${IMAGE_LEFT_OUT}`;
  return block.is_error ? `Error: ${text}` : text;
}

/** A picture block as a data URL; null for one that is not held as base64. */
function imageURL(block: { type: string; source?: unknown }): string | null {
  const source = block.source as { type?: string; media_type?: string; data?: string } | undefined;
  return block.type === "image" && source?.type === "base64" ? `data:${source.media_type};base64,${source.data}` : null;
}

/**
 * A PDF block as OpenAI takes files inline: a name and a data URL, in `input_file` for the
 * Responses API and in a `file` part for Chat Completions.
 */
function pdfFile(block: { type: string; source?: unknown; title?: string | null }): { filename: string; url: string } | null {
  const source = block.source as { type?: string; media_type?: string; data?: string } | undefined;
  if (source?.type !== "base64" || source.media_type !== "application/pdf") return null;
  return { filename: block.title || "document.pdf", url: `data:application/pdf;base64,${source.data}` };
}

/** A tool result's pictures as data URLs. */
function toolResultImages(block: ToolResultBlock): string[] {
  if (typeof block.content === "string") return [];
  return (block.content ?? []).flatMap((b) => imageURL(b) ?? []);
}

function hasImages(messages: readonly Message[]): boolean {
  return messages.some(
    (m) =>
      typeof m.content !== "string" &&
      (m.content ?? []).some((b) => imageURL(b) !== null || (b.type === "tool_result" && toolResultImages(b).length > 0)),
  );
}

function chatUsage(usage: OpenAI.Completions.CompletionUsage | null): Usage {
  // DeepSeek reports cache hits in its own field instead of prompt_tokens_details.
  const extra = usage as { prompt_cache_hit_tokens?: unknown } | null;
  const cached =
    usage?.prompt_tokens_details?.cached_tokens ??
    (typeof extra?.prompt_cache_hit_tokens === "number" ? extra.prompt_cache_hit_tokens : 0);
  return {
    inputTokens: (usage?.prompt_tokens ?? 0) - cached,
    outputTokens: usage?.completion_tokens ?? 0,
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  };
}

/** Sent until the endpoint rejects them, then left out for the rest of the session. */
class ReasoningSettings {
  enabled = true;

  async turn(model: string, request: ModelTurnRequest, attempt: () => Promise<ModelTurn>): Promise<ModelTurn> {
    try {
      return await retryStream(request, attempt);
    } catch (err) {
      if (!this.enabled || !isUnsupportedReasoning(err)) throw err;
      this.enabled = false;
      request.onEvent({
        type: "notice",
        code: "reasoning_unsupported",
        detail: model,
        message: `${model} does not take reasoning settings; continuing without them.`,
      });
      return retryStream(request, attempt);
    }
  }
}

/** Sent until the endpoint rejects them; after that, tool results say a picture was left out. */
class ImageSettings {
  enabled = true;

  async turn(model: string, request: ModelTurnRequest, attempt: () => Promise<ModelTurn>): Promise<ModelTurn> {
    try {
      return await attempt();
    } catch (err) {
      if (!this.enabled || !hasImages(request.messages) || !isUnsupportedImage(err)) throw err;
      this.enabled = false;
      request.onEvent({
        type: "notice",
        code: "images_unsupported",
        detail: model,
        message: `${model} does not accept images; continuing without the screenshots.`,
      });
      return attempt();
    }
  }
}

/**
 * Text-only services reject an image part each in their own words: DeepSeek fails to parse the
 * body ("unknown variant `image_url`, expected `text`"), others name vision or multimodal input.
 */
function isUnsupportedImage(err: unknown): boolean {
  if (!(err instanceof OpenAI.BadRequestError || err instanceof OpenAI.UnprocessableEntityError)) return false;
  return /image|vision|multi-?modal|expected `?(text|string)/i.test(apiMessage(err));
}

/** Services word this differently: OpenAI says "unsupported", others "unrecognized" or "extra inputs are not permitted". */
function isUnsupportedReasoning(err: unknown): boolean {
  if (!(err instanceof OpenAI.BadRequestError || err instanceof OpenAI.UnprocessableEntityError)) return false;
  const message = apiMessage(err);
  return /reasoning/i.test(message) && /(unsupported|not supported|unrecognized|unknown|not permitted)/i.test(message);
}
