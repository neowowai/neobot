import type { TodoItem } from "@neobot/protocol";
import type { Message } from "./model/types";

/** The share of the context window at which the conversation is summarized before the next request. */
export const COMPACT_AT = 0.8;
/** Assumed for a model whose window is neither known nor set by the user. */
export const DEFAULT_CONTEXT_WINDOW = 128_000;

/**
 * Asks for the summary. The request still carries the session's tools, since changing them
 * would miss the cached prefix, so the last sentence keeps the model from calling one.
 */
export const SUMMARY_PROMPT =
  "Summarize the transcript inside <summary></summary> tags. Include relevant information in the summary such that this " +
  "conversation will be continued by a new context window without needing to redo work or be reprovided with relevant " +
  "constraints or context. Be sure to preserve: (1) any difficulties or problems that came up, and how they were handled or " +
  "resolved; (2) any possibilities, options, or approaches that were raised, tried, or set aside, and why; (3) anything that " +
  "was asked for, decided, agreed, ruled out, or established as a preference, constraint, or boundary - stated exactly; " +
  "(4) exactly where things stand now - what has been covered, settled, or completed so far, with the files changed and " +
  "the commands and checks that were run and their results; (5) anything still open, unresolved, promised, or expected to " +
  "happen next; (6) specific details that would be hard to reconstruct - file paths, names, numbers, dates, exact wording, " +
  "error messages, links or references - kept exactly. Be complete on these even at the cost of length; keep everything " +
  "else concise. Weight the two voices differently: keep what the user said, asked for, shared, or established carefully " +
  "and close to their own words; your own explanations and reasoning can be condensed much further, to what they concluded " +
  "or produced - as long as nothing in the six items above is dropped. Do not call any tools while writing this summary; " +
  "respond with text only.";

const SUMMARY_OPEN = "<conversation-summary>";
const SUMMARY_CLOSE = "</conversation-summary>";

/** The summary out of the model's answer: what is inside the tags, or all of it when it used none. */
export function summaryFrom(answer: string): string | null {
  const tagged = /<summary>([\s\S]*?)(?:<\/summary>|$)/.exec(answer);
  const summary = (tagged ? tagged[1] : answer)?.trim() ?? "";
  return summary === "" ? null : summary;
}

/** The request that asks for a summary of `context`, which it leaves unchanged up to its last message. */
export function withSummaryPrompt(context: readonly Message[]): Message[] {
  const last = context.at(-1);
  const prompt = { type: "text" as const, text: SUMMARY_PROMPT };
  if (last?.role !== "user") return [...context, { role: "user", content: [prompt] }];
  const blocks = typeof last.content === "string" ? [{ type: "text" as const, text: last.content }] : (last.content ?? []);
  return [...context.slice(0, -1), { role: "user", content: [...blocks, prompt] }];
}

export interface SummaryMessageParts {
  /** The first message's preamble, made again: the date and the project's rules may have changed. */
  environment: string;
  summary: string;
  /** Where the whole conversation is saved, for details the summary lacks. */
  transcriptFile: string;
  checklist: readonly TodoItem[];
  /** The agent was in the middle of a task and goes on with it; otherwise the user's next message follows. */
  midTask: boolean;
}

/** The message a summarized conversation goes on from, in place of everything before it. */
export function summaryMessage(parts: SummaryMessageParts): Message {
  const lines = [
    "This conversation continues from an earlier part that no longer fits in your context. The summary below is all you " +
      "have of that part: the files you read, the output of commands and your own earlier reasoning are gone. Read a file " +
      "again before you rely on what it contains or change it.",
    `The earlier part is saved in full at ${parts.transcriptFile}, one JSON message per line; search it with grep when you need an exact detail the summary lacks.`,
    SUMMARY_OPEN,
    parts.summary,
    SUMMARY_CLOSE,
  ];
  if (parts.checklist.length > 0) {
    const mark = { pending: " ", in_progress: "~", completed: "x" } as const;
    lines.push("Your checklist as you last set it with todo_write:", ...parts.checklist.map((t) => `- [${mark[t.status]}] ${t.content}`));
  }
  lines.push(
    parts.midTask
      ? "Go on with the task from where the summary leaves it. Do not ask the user to repeat anything, and do not redo work the summary says is done."
      : "The user's next message follows.",
  );
  return {
    role: "user",
    content: [
      { type: "text", text: parts.environment },
      { type: "text", text: lines.join("\n") },
    ],
  };
}

/** The summary a summary message carries, for showing it to the user. */
export function summaryOf(message: Message): string {
  const blocks = typeof message.content === "string" ? [] : (message.content ?? []);
  for (const block of blocks) {
    if (block.type !== "text") continue;
    const start = block.text.indexOf(SUMMARY_OPEN);
    const end = block.text.lastIndexOf(SUMMARY_CLOSE);
    if (start !== -1 && end > start) return block.text.slice(start + SUMMARY_OPEN.length, end).trim();
  }
  return "";
}

const IMAGE_TOKENS = 1_600;

/**
 * Roughly how many tokens some text is: a CJK character is about a token, other text about a
 * token per 3.5 characters. Only for sizes the provider has not reported yet.
 */
export function estimateTextTokens(text: string): number {
  const cjk = text.match(/[　-鿿가-힯＀-￯]/g)?.length ?? 0;
  return Math.ceil((cjk * 11) / 10 + (text.length - cjk) / 3.5);
}

export function estimateTokens(messages: readonly Message[]): number {
  let total = 0;
  const count = (text: string) => {
    total += estimateTextTokens(text);
  };
  for (const message of messages) {
    total += 4;
    if (typeof message.content === "string") {
      count(message.content);
      continue;
    }
    for (const block of message.content ?? []) {
      if (block.type === "text") count(block.text);
      else if (block.type === "thinking") count(block.thinking);
      else if (block.type === "tool_use") count(JSON.stringify(block.input ?? {}));
      else if (block.type === "image") total += IMAGE_TOKENS;
      else if (block.type === "document") total += block.source.type === "base64" ? Math.ceil(block.source.data.length / 8) : IMAGE_TOKENS;
      else if (block.type === "tool_result") {
        if (typeof block.content === "string") count(block.content);
        else for (const part of block.content ?? []) part.type === "text" ? count(part.text) : (total += IMAGE_TOKENS);
      }
    }
  }
  return total;
}

const MAX_RENDERED_INPUT = 2_000;
const MAX_RENDERED_RESULT = 4_000;

/**
 * The conversation as plain text of at most `maxChars`, for a summary request when the
 * conversation itself is already too long to send: the start and, mostly, the end are kept.
 */
export function renderTranscript(messages: readonly Message[], maxChars: number): string {
  const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)} […]` : text);
  const parts: string[] = [];
  for (const message of messages) {
    const blocks = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : (message.content ?? []);
    const lines: string[] = [];
    for (const block of blocks) {
      if (block.type === "text") lines.push(block.text);
      else if (block.type === "tool_use") lines.push(`[called ${block.name}: ${clip(JSON.stringify(block.input ?? {}), MAX_RENDERED_INPUT)}]`);
      else if (block.type === "image") lines.push("[a picture]");
      else if (block.type === "document") lines.push("[a PDF]");
      else if (block.type === "tool_result") {
        const text =
          typeof block.content === "string"
            ? block.content
            : (block.content ?? []).map((part) => (part.type === "text" ? part.text : "[a picture]")).join("\n");
        lines.push(`[${block.is_error ? "tool error" : "tool result"}: ${clip(text, MAX_RENDERED_RESULT)}]`);
      }
    }
    if (lines.length > 0) parts.push(`## ${message.role === "user" ? "User" : "Assistant"}\n${lines.join("\n")}`);
  }
  const all = parts.join("\n\n");
  if (all.length <= maxChars) return all;
  const head = Math.floor(maxChars * 0.2);
  return `${all.slice(0, head)}\n\n[… the middle of the conversation is left out here …]\n\n${all.slice(-(maxChars - head))}`;
}
