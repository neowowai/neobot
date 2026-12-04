import type { HostEvent, RunResult } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { noteFor, noteLanguage } from "../src/main/notify";

const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const ended = (patch: Partial<RunResult>): HostEvent => ({
  type: "run_end",
  sessionId: "s1",
  result: { sessionId: "s1", stopReason: "end_turn", finalText: "", turns: 3, usage, ...patch },
  error: null,
});
const context = { title: "Fix the tests", language: "en" as const };

describe("telling the user about a task they are not looking at", () => {
  it("says what a finished task concluded, in one line", () => {
    expect(noteFor(ended({ finalText: "All 12 tests pass now.\n\nI changed `src/a.ts`." }), context)).toEqual({
      sessionId: "s1",
      title: "Fix the tests",
      body: "All 12 tests pass now. I changed `src/a.ts`.",
    });
    expect(noteFor(ended({ finalText: "x".repeat(300) }), context)?.body).toHaveLength(140);
    expect(noteFor(ended({}), { ...context, title: "" })).toMatchObject({ title: "NeoBot", body: "Finished." });
  });

  it("says why a task stopped by itself, and nothing when the user stopped it", () => {
    expect(noteFor(ended({ stopReason: "max_turns" }), context)?.body).toBe("Stopped: it reached the limit of steps.");
    expect(noteFor({ type: "run_end", sessionId: "s1", result: null, error: { kind: "rate_limit", detail: "429 slow down" } }, context)?.body).toBe(
      "Stopped with an error: 429 slow down",
    );
    expect(noteFor(ended({ stopReason: "aborted" }), context)).toBeNull();
    expect(noteFor(ended({ turns: 0 }), context)).toBeNull();
  });

  it("says when a task waits for an answer, and for which", () => {
    const asks = (kind: "exec" | "plan", summary: string): HostEvent => ({
      type: "permission_request",
      sessionId: "s1",
      requestId: "r1",
      request: { toolName: "bash", kind, summary, target: summary, canAllowAlways: kind === "exec" },
    });
    expect(noteFor(asks("exec", "npm install left-pad"), context)?.body).toBe("Needs your answer: npm install left-pad");
    expect(noteFor(asks("plan", "present a plan"), { ...context, language: "zh-CN" })?.body).toBe("提出了一份计划，等你批准。");
  });

  it("stays silent about everything else", () => {
    expect(noteFor({ type: "agent", sessionId: "s1", event: { type: "text_delta", text: "hi" } }, context)).toBeNull();
    expect(noteFor({ type: "session_deleted", sessionId: "s1" }, context)).toBeNull();
  });

  it("writes in the user's language, or the system's", () => {
    expect(noteLanguage("zh-CN", "en-US")).toBe("zh-CN");
    expect(noteLanguage("system", "zh-Hans-CN")).toBe("zh-CN");
    expect(noteLanguage("system", "de-DE")).toBe("en");
  });
});
