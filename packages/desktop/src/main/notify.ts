import type { HostEvent, Language } from "@neobot/protocol";

export interface Note {
  sessionId: string;
  title: string;
  body: string;
}

const WORDS = {
  en: {
    task: "NeoBot",
    done: "Finished.",
    plan: "Has a plan for you to approve.",
    asks: (what: string) => `Needs your answer: ${what}`,
    failed: (detail: string) => `Stopped with an error: ${detail}`,
    stopped: {
      max_tokens: "Stopped: the answer was too long.",
      max_turns: "Stopped: it reached the limit of steps.",
      refusal: "Stopped: the model declined.",
      context_window_exceeded: "Stopped: the conversation is too long for the model.",
    },
  },
  "zh-CN": {
    task: "NeoBot",
    done: "已完成。",
    plan: "提出了一份计划，等你批准。",
    asks: (what: string) => `需要你确认：${what}`,
    failed: (detail: string) => `因出错而停止：${detail}`,
    stopped: {
      max_tokens: "已停止：回答太长。",
      max_turns: "已停止：达到了步数上限。",
      refusal: "已停止：模型拒绝了请求。",
      context_window_exceeded: "已停止：对话超出了模型的上下文长度。",
    },
  },
} as const;

/** The language notifications are written in: the user's choice, or the system's. */
export function noteLanguage(language: Language, systemLocale: string): keyof typeof WORDS {
  if (language === "system") return systemLocale.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
  return language;
}

const shorten = (text: string, max = 140) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

/**
 * What to tell the user about an event when they are not looking at the window: a task that
 * finished or stopped by itself, or one that waits for their answer. Null for everything else,
 * a task the user stopped themselves among it.
 */
export function noteFor(event: HostEvent, context: { title: string; language: keyof typeof WORDS }): Note | null {
  const words = WORDS[context.language];
  const title = context.title || words.task;
  if (event.type === "permission_request") {
    const body = event.request.kind === "plan" ? words.plan : words.asks(shorten(event.request.summary));
    return { sessionId: event.sessionId, title, body };
  }
  if (event.type !== "run_end") return null;
  if (event.error) return { sessionId: event.sessionId, title, body: words.failed(shorten(event.error.detail || event.error.kind)) };
  const result = event.result;
  if (!result || result.stopReason === "aborted") return null;
  if (result.stopReason !== "end_turn") return { sessionId: event.sessionId, title, body: words.stopped[result.stopReason] };
  // A run without a model turn is the user's own doing, such as asking for a summary.
  if (result.turns === 0) return null;
  return { sessionId: event.sessionId, title, body: shorten(result.finalText) || words.done };
}
