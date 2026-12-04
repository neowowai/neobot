import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { AgentEvent, Usage } from "@neobot/protocol";
import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { AgentSession, type Message, type ModelClient, type ModelTurn, type ModelTurnRequest } from "../src";
import {
  estimateTokens,
  renderTranscript,
  SUMMARY_PROMPT,
  summaryFrom,
  summaryMessage,
  summaryOf,
  withSummaryPrompt,
} from "../src/compaction";
import { isContextOverflow } from "../src/model/errors";
import { tempDir, text, toolUse } from "./helpers";

type Step = ModelTurn | Error;

/** Replies with the scripted steps in order, throwing those that are errors; its context holds 1,000 tokens. */
class SmallModel implements ModelClient {
  readonly provider = "anthropic";
  readonly name = "small";
  readonly requests: ModelTurnRequest[] = [];

  constructor(
    private readonly steps: Step[],
    readonly contextWindow = 1_000,
  ) {}

  async turn(request: ModelTurnRequest): Promise<ModelTurn> {
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const next = this.steps.shift();
    if (!next) throw new Error("SmallModel ran out of steps");
    if (next instanceof Error) throw next;
    return next;
  }
}

const used = (tokens: number): Usage => ({ inputTokens: tokens, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });

/** A turn after which the conversation takes `tokens` of the context. */
function reply(content: ModelTurn["content"], tokens = 10, stopReason: ModelTurn["stopReason"] = "end_turn"): ModelTurn {
  return { content, stopReason, usage: used(tokens) };
}

const tooLong = () =>
  Anthropic.APIError.generate(400, { error: { message: "prompt is too long: 1204 tokens > 1000 maximum" } }, "bad request", new Headers());

async function setup(model: ModelClient, extra: Partial<Parameters<typeof AgentSession.create>[0]> = {}) {
  const workspace = await tempDir();
  const dataDir = await tempDir("neobot-home-");
  const events: AgentEvent[] = [];
  const session = await AgentSession.create({ model, workspace, dataDir, permissionMode: "bypass", onEvent: (e) => events.push(e), ...extra });
  return { session, workspace, dataDir, events };
}

const texts = (message: Message | undefined) =>
  (Array.isArray(message?.content) ? message.content : []).flatMap((b) => (b.type === "text" ? [b.text] : []));

describe("summarizing a long conversation", () => {
  it("summarizes in the middle of a task once the context is nearly full, and goes on from the summary", async () => {
    const model = new SmallModel([
      reply([text("Looking."), toolUse("t1", "glob", { pattern: "*.md" })], 900, "tool_use"),
      reply([text("<summary>The user wants the docs listed. glob found README.md.</summary>")]),
      reply([text("There is one: README.md.")]),
    ]);
    const { session, workspace, events } = await setup(model);
    await writeFile(path.join(workspace, "README.md"), "# Demo\n");
    await writeFile(path.join(workspace, "AGENTS.md"), "Always use tabs.");

    const result = await session.send("list the docs");
    expect(result).toMatchObject({ stopReason: "end_turn", finalText: "There is one: README.md.", turns: 2 });

    const [, summaryRequest, resumed] = model.requests;
    expect(summaryRequest?.tools).toEqual(model.requests[0]?.tools);
    expect(summaryRequest?.messages.slice(0, 2)).toEqual(model.requests[0] ? [...model.requests[0].messages, session.history[1]] : []);
    const asked = summaryRequest?.messages.at(-1);
    expect(Array.isArray(asked?.content) && asked.content.map((b) => b.type)).toEqual(["tool_result", "text"]);
    expect(texts(asked).at(-1)).toBe(SUMMARY_PROMPT);

    expect(resumed?.messages).toHaveLength(1);
    const [environment, summary] = texts(resumed?.messages[0]);
    expect(environment).toContain("<environment>");
    expect(environment).toContain("Always use tabs.");
    expect(summary).toContain("The user wants the docs listed. glob found README.md.");
    expect(summary).toContain(path.join(session.sessionDir, "transcript.jsonl"));
    expect(summary).toMatch(/Go on with the task/);

    expect(session.history.map((m) => m.role)).toEqual(["user", "assistant", "user", "user", "assistant"]);
    expect(session.items().map((i) => i.type)).toEqual(["user", "assistant", "tool", "compaction", "assistant"]);
    expect(session.items()[3]).toEqual({ type: "compaction", summary: "The user wants the docs listed. glob found README.md." });
    expect(events.filter((e) => e.type === "compaction_start" || e.type === "compaction_end").map((e) => e.type)).toEqual([
      "compaction_start",
      "compaction_end",
    ]);
    expect(events.some((e) => e.type === "text_delta")).toBe(false);
    expect(session.contextTokens).toBeLessThan(800);
  });

  it("only adds to the saved transcript, and a reopened session goes on from the summary", async () => {
    const model = new SmallModel([reply([text("One.")], 900), reply([text("<summary>They said one.</summary>")]), reply([text("Two.")])]);
    const { session, workspace, dataDir } = await setup(model);
    await session.send("first");
    const before = await readFile(path.join(session.sessionDir, "transcript.jsonl"), "utf8");

    await session.send("second");
    const after = await readFile(path.join(session.sessionDir, "transcript.jsonl"), "utf8");
    expect(after.startsWith(before)).toBe(true);
    expect(after.split("\n").filter((line) => line.startsWith('{"summary":'))).toHaveLength(1);

    const sent = model.requests[2]?.messages ?? [];
    expect(sent.map((m) => m.role)).toEqual(["user", "user"]);
    expect(texts(sent[0])[1]).toMatch(/The user's next message follows\.$/);
    expect(texts(sent[1])).toEqual(["second"]);
    expect(texts(model.requests[1]?.messages.at(-1))).toEqual([SUMMARY_PROMPT]);

    // A session that has not heard from the model yet estimates its size, the tools and system prompt included.
    const again = new SmallModel([reply([text("Three.")])], 100_000);
    const reopened = await AgentSession.create({ model: again, workspace, dataDir, resumeSessionId: session.id });
    expect(reopened.items().map((i) => i.type)).toEqual(["user", "assistant", "compaction", "user", "assistant"]);
    await reopened.send("third");
    expect(again.requests[0]?.messages.map((m) => m.role)).toEqual(["user", "user", "assistant", "user"]);
    expect(texts(again.requests[0]?.messages[0])[1]).toContain("They said one.");
  });

  it("summarizes a shortened copy when the provider says the conversation is too long, then tries again", async () => {
    const model = new SmallModel([
      reply([toolUse("t1", "glob", { pattern: "*" })], 10, "tool_use"),
      tooLong(),
      reply([text("<summary>Listing files.</summary>")]),
      reply([text("Done.")]),
    ]);
    const { session, events } = await setup(model);
    expect(await session.send("list files")).toMatchObject({ stopReason: "end_turn", finalText: "Done." });

    const summaryRequest = model.requests[2];
    expect(summaryRequest?.tools).toEqual([]);
    expect(summaryRequest?.messages).toHaveLength(1);
    expect(String(summaryRequest?.messages[0]?.content)).toMatch(/^<transcript>\n## User[\s\S]*\[called glob: \{"pattern":"\*"\}\][\s\S]*<\/transcript>/);
    expect(model.requests[3]?.messages).toHaveLength(1);
    expect(events.some((e) => e.type === "notice")).toBe(false);
  });

  it("goes on from a summary when the provider no longer accepts the thinking in the history", async () => {
    const stale = () =>
      Anthropic.APIError.generate(
        400,
        { error: { message: "messages.1.content.0: Invalid `signature` in `thinking` block. The block is bound to a different conversation." } },
        "bad request",
        new Headers(),
      );
    const model = new SmallModel([reply([text("One.")]), stale(), reply([text("<summary>They said one.</summary>")]), reply([text("Two.")])], 100_000);
    const { session, events } = await setup(model);
    await session.send("first");
    expect(await session.send("second")).toMatchObject({ stopReason: "end_turn", finalText: "Two." });
    expect(model.requests[2]?.tools).toEqual([]);
    expect(String(model.requests[2]?.messages[0]?.content)).toContain("second");
    expect(model.requests[3]?.messages).toHaveLength(1);
    expect(events.some((e) => e.type === "compaction_end" && e.summary === "They said one.")).toBe(true);
  });

  it("ends the run when even the shortened copy cannot be summarized", async () => {
    const model = new SmallModel([tooLong(), tooLong(), tooLong(), tooLong()]);
    const { session, events } = await setup(model);
    await session.send("one");
    expect(session.history).toHaveLength(1);
    const { session: longer } = await setup(new SmallModel([reply([text("a")]), reply([text("b")]), tooLong(), tooLong(), tooLong(), tooLong()]));
    await longer.send("one");
    await longer.send("two");
    expect(await longer.send("three")).toMatchObject({ stopReason: "context_window_exceeded" });
    expect(events.filter((e) => e.type === "notice")).toEqual([]);
  });

  it("goes on at full length when the model writes no summary, and does not ask again every round", async () => {
    const model = new SmallModel([
      reply([toolUse("t1", "glob", { pattern: "*" })], 900, "tool_use"),
      reply([toolUse("x", "glob", { pattern: "*" })], 10, "tool_use"),
      reply([text("  ")]),
      reply([toolUse("t2", "glob", { pattern: "*" })], 900, "tool_use"),
      reply([text("Done.")], 900),
    ]);
    const { session, events } = await setup(model);
    expect(await session.send("list files")).toMatchObject({ stopReason: "end_turn", turns: 3 });
    expect(model.requests).toHaveLength(5);
    expect(model.requests[4]?.messages).toHaveLength(5);
    expect(events.filter((e) => e.type === "notice").map((e) => e.type === "notice" && e.code)).toEqual(["compaction_failed"]);
    expect(session.items().some((i) => i.type === "compaction")).toBe(false);
    expect(session.history.every((m) => JSON.stringify(m).includes('"x"') === false)).toBe(true);
  });

  it("makes the model read a file again before changing it", async () => {
    const model = new SmallModel([
      reply([toolUse("t1", "read_file", { path: "a.txt" })], 900, "tool_use"),
      reply([text("<summary>Read a.txt, about to change it.</summary>")]),
      reply([toolUse("t2", "edit_file", { path: "a.txt", old_string: "one", new_string: "two" })], 10, "tool_use"),
      reply([text("Stopped.")]),
    ]);
    const { session, workspace } = await setup(model);
    await writeFile(path.join(workspace, "a.txt"), "one\n");
    await session.send("change a.txt");
    expect(await readFile(path.join(workspace, "a.txt"), "utf8")).toBe("one\n");
    expect(session.items().at(-2)).toMatchObject({ type: "tool", name: "edit_file", status: "error" });
  });

  it("summarizes when asked, keeps the checklist, and has nothing to summarize in a new session", async () => {
    const todos = [
      { content: "Read the code", status: "completed" },
      { content: "Fix the bug", status: "in_progress" },
    ];
    const model = new SmallModel([
      reply([text("On it."), toolUse("t1", "todo_write", { todos })], 10, "tool_use"),
      reply([text("Started.")]),
      reply([text("Summary without tags.")]),
    ]);
    const { session } = await setup(model);
    await expect(session.compactNow()).rejects.toThrow(/nothing to summarize/);
    await session.send("fix it");
    expect(await session.compactNow()).toMatchObject({ stopReason: "end_turn", turns: 0 });
    const summary = texts(session.context()[0])[1] ?? "";
    expect(session.context()).toHaveLength(1);
    expect(summary).toContain("- [x] Read the code\n- [~] Fix the bug");
    expect(session.items().at(-1)).toEqual({ type: "compaction", summary: "Summary without tags." });
    expect(session.checklist).toEqual(todos);
  });

  it("uses the window the user set over the one the model reports", async () => {
    const model = new SmallModel([reply([text("One.")], 900), reply([text("Two.")], 900)]);
    const { session } = await setup(model, { contextWindow: 50_000 });
    await session.send("first");
    await session.send("second");
    expect(model.requests).toHaveLength(2);
    expect(session.contextWindow).toBe(50_000);
    session.setContextWindow(null);
    expect(session.contextWindow).toBe(1_000);
  });
});

describe("summary helpers", () => {
  const user = (value: string): Message => ({ role: "user", content: [{ type: "text", text: value }] });

  it("takes the summary from its tags, from an unclosed tag, or from the whole answer", () => {
    expect(summaryFrom("Here.\n<summary>\nA\nB\n</summary>\nBye")).toBe("A\nB");
    expect(summaryFrom("<summary>cut off at the len")).toBe("cut off at the len");
    expect(summaryFrom("  plain  ")).toBe("plain");
    expect(summaryFrom("<summary>  </summary>")).toBeNull();
    expect(summaryFrom("")).toBeNull();
  });

  it("asks in the last user message, or in a new one after the assistant's", () => {
    const assistant: Message = { role: "assistant", content: [{ type: "text", text: "hi" }] };
    expect(withSummaryPrompt([user("a"), assistant]).map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    const merged = withSummaryPrompt([user("a")]);
    expect(merged).toHaveLength(1);
    expect(texts(merged[0])).toEqual(["a", SUMMARY_PROMPT]);
  });

  it("reads the summary back out of the message that carries it", () => {
    const message = summaryMessage({ environment: "<environment>", summary: "It has </conversation-summary> in it.", transcriptFile: "/t.jsonl", checklist: [], midTask: false });
    expect(summaryOf(message)).toBe("It has </conversation-summary> in it.");
    expect(summaryOf(user("nothing"))).toBe("");
  });

  it("estimates text, pictures and tool results, counting CJK characters as about a token each", () => {
    expect(estimateTokens([user("a".repeat(350))])).toBe(104);
    expect(estimateTokens([user("汉".repeat(100))])).toBe(114);
    const picture: Message = { role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: "x".repeat(90_000) } }] };
    expect(estimateTokens([picture])).toBe(1_604);
  });

  it("renders a conversation as text, keeping its start and mostly its end when it is cut", () => {
    const messages: Message[] = [
      user("START " + "a".repeat(500)),
      { role: "assistant", content: [{ type: "tool_use", id: "t", name: "bash", input: { command: "ls" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "file.txt", is_error: true }] },
      user("b".repeat(500) + " END"),
    ];
    const whole = renderTranscript(messages, 100_000);
    expect(whole).toContain('[called bash: {"command":"ls"}]');
    expect(whole).toContain("[tool error: file.txt]");
    const cut = renderTranscript(messages, 300);
    expect(cut.startsWith("## User\nSTART")).toBe(true);
    expect(cut.endsWith(" END")).toBe(true);
    expect(cut).toContain("the middle of the conversation is left out");
    expect(cut.length).toBeLessThan(400);
  });

  it("recognizes a too-long request in each provider's words, and nothing else", () => {
    const anthropic = (status: number, message: string) => Anthropic.APIError.generate(status, { error: { message } }, message, new Headers());
    const openai = (body: object) => OpenAI.APIError.generate(400, body, "bad request", new Headers());
    expect(isContextOverflow(anthropic(400, "prompt is too long: 250000 tokens > 200000 maximum"))).toBe(true);
    expect(isContextOverflow(anthropic(413, "Request too large"))).toBe(true);
    expect(isContextOverflow(openai({ error: { message: "x", code: "context_length_exceeded" } }))).toBe(true);
    expect(isContextOverflow(openai({ error: { message: "This model's maximum context length is 65536 tokens." } }))).toBe(true);
    expect(isContextOverflow(anthropic(400, "document blocks are not supported"))).toBe(false);
    expect(isContextOverflow(anthropic(429, "prompt is too long"))).toBe(false);
    expect(isContextOverflow(new Error("prompt is too long"))).toBe(false);
  });
});
