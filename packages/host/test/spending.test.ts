import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ProviderId, Usage } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { AgentSession, HostService, MemorySecretStore, type Message, type ModelClient, type ModelTurn, type ModelTurnRequest } from "../src";
import { anthropicContextWindow, anthropicPrice } from "../src/model/anthropic";
import { modelFacts } from "../src/model/factory";
import type { ModelPrice } from "../src/model/types";
import { EventLog, tempDir, text, toolUse } from "./helpers";

const used = (inputTokens: number, outputTokens: number, cacheReadTokens = 0, cacheWriteTokens = 0): Usage => ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens });
const texts = (message: Message | undefined) =>
  (Array.isArray(message?.content) ? message.content : []).flatMap((b) => (b.type === "text" ? [b.text] : []));

/** A model with a name, perhaps a price, and scripted replies; it records what it was asked. */
class NamedModel implements ModelClient {
  readonly requests: ModelTurnRequest[] = [];

  constructor(
    readonly name: string,
    private readonly replies: ModelTurn[],
    readonly price?: ModelPrice,
    readonly provider: ProviderId = "anthropic",
  ) {}

  async turn(request: ModelTurnRequest): Promise<ModelTurn> {
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const next = this.replies.shift();
    if (!next) throw new Error(`${this.name} ran out of replies`);
    return next;
  }
}

const reply = (content: ModelTurn["content"], usage: Usage, stopReason: ModelTurn["stopReason"] = "end_turn"): ModelTurn => ({ content, stopReason, usage });
const PRICE: ModelPrice = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };

describe("what a task has used", () => {
  it("adds up every turn at the model's price, and is still there when the task is reopened", async () => {
    const workspace = await tempDir();
    const dataDir = await tempDir("neobot-home-");
    const model = new NamedModel("priced", [reply([text("One.")], used(1_000_000, 100_000, 2_000_000, 400_000)), reply([text("Two.")], used(500_000, 0))], PRICE);
    // A window wide enough that these token counts do not make the conversation be summarized.
    const session = await AgentSession.create({ model, workspace, dataDir, sandbox: null, contextWindow: 100_000_000 });
    await session.send("first");
    // 1M input at $4, 0.1M output at $20, 2M cache reads at $0.20, 0.4M cache writes at $5.
    expect(session.spending).toEqual({ usage: used(1_000_000, 100_000, 2_000_000, 400_000), usd: 4 + 2 + 0.4 + 2, partial: false });
    await session.send("second");
    expect(session.spending.usd).toBeCloseTo(10.4, 6);

    const reopened = await AgentSession.create({ model: new NamedModel("priced", [], PRICE), workspace, dataDir, sandbox: null, resumeSessionId: session.id });
    expect(reopened.spending).toMatchObject({ usage: used(1_500_000, 100_000, 2_000_000, 400_000), partial: false });
  });

  it("counts what sub-agents and summaries used, and says when some of it has no known price", async () => {
    const lead: ModelTurn[] = [
      reply([toolUse("a1", "agent", { description: "Look", prompt: "Look around." })], used(100, 10), "tool_use"),
      reply([text("Done.")], used(200, 20)),
      reply([text("<summary>Looked around.</summary>")], used(300, 30)),
    ];
    const sub = [reply([text("Nothing there.")], used(1_000, 100))];
    const model: ModelClient = {
      provider: "anthropic",
      name: "unpriced",
      turn: async (request) => (request.system.startsWith("You are a sub-agent") ? sub.shift() : lead.shift()) as ModelTurn,
    };
    const session = await AgentSession.create({ model, workspace: await tempDir(), dataDir: await tempDir("neobot-home-"), sandbox: null, permissionMode: "bypass" });
    await session.send("look");
    await session.compactNow();
    expect(session.spending).toEqual({ usage: used(1_600, 160), usd: 0, partial: true });
  });

  it("knows Anthropic's list prices and context windows, and guesses none", () => {
    expect(anthropicPrice("claude-opus-5-5")).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
    expect(anthropicPrice("claude-fable-5-2")).toEqual({ input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 });
    expect(anthropicPrice("claude-haiku-5-5")).toBeUndefined();
    expect(anthropicPrice("some-gateway-model")).toBeUndefined();
    expect(anthropicContextWindow("claude-haiku-4-5-20251001")).toBe(200_000);
    expect(modelFacts("anthropic", "claude-sonnet-5-5")).toEqual({ contextWindow: 1_000_000, price: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 } });
    expect(modelFacts("openai-compatible", "claude-sonnet-5-5")).toEqual({});
  });
});

describe("changing a task's model", () => {
  it("has the old model summarize, and the new one go on from the summary", async () => {
    const workspace = await tempDir();
    const dataDir = await tempDir("neobot-home-");
    const first = new NamedModel("first", [reply([text("Hello.")], used(10, 5)), reply([text("<summary>They said hello.</summary>")], used(20, 5))]);
    const second = new NamedModel("second", [reply([text("Hello again.")], used(10, 5))], undefined, "openai-compatible");
    const session = await AgentSession.create({ model: first, workspace, dataDir, sandbox: null });
    await session.send("hello");

    expect(await session.switchModel(second, 64_000)).toMatchObject({ stopReason: "end_turn", turns: 0 });
    expect(first.requests).toHaveLength(2);
    expect(session.model).toBe("second");
    expect(session.provider).toBe("openai-compatible");
    expect(session.contextWindow).toBe(64_000);
    expect(session.items().map((i) => i.type)).toEqual(["user", "assistant", "compaction"]);

    await session.send("and now?");
    expect(second.requests[0]?.messages.map((m) => m.role)).toEqual(["user", "user"]);
    expect(texts(second.requests[0]?.messages[0])[1]).toContain("They said hello.");
    expect(JSON.parse(await readFile(path.join(session.sessionDir, "meta.json"), "utf8"))).toMatchObject({ provider: "openai-compatible", model: "second" });
  });

  it("changes nothing when it is the same model, or when no summary could be made", async () => {
    const first = new NamedModel("first", [reply([text("Hello.")], used(10, 5)), reply([text("  ")], used(1, 1)), reply([text("")], used(1, 1))]);
    const session = await AgentSession.create({ model: first, workspace: await tempDir(), dataDir: await tempDir("neobot-home-"), sandbox: null });
    await session.send("hello");
    await session.switchModel(new NamedModel("first", []), null);
    expect(first.requests).toHaveLength(1);
    await expect(session.switchModel(new NamedModel("second", []), null)).rejects.toThrow(/could not be summarized for second, so the task stays on first/);
    expect(session.model).toBe("first");
    expect(session.items().some((i) => i.type === "compaction")).toBe(false);
  });

  it("moves a task through the host, which then talks to the new model, also after reopening", async () => {
    const dataDir = await tempDir("neobot-home-");
    const workspace = await tempDir();
    const log = new EventLog();
    const made: string[] = [];
    const replies: Record<string, ModelTurn[]> = {
      "claude-opus-5-5": [reply([text("Hello.")], used(10, 5)), reply([text("<summary>Greeted.</summary>")], used(10, 5))],
      "model-b": [reply([text("Carrying on.")], used(10, 5)), reply([text("Still here.")], used(10, 5))],
    };
    const createModel = (provider: ProviderId, name: string) => {
      made.push(`${provider}/${name}`);
      return new NamedModel(name, replies[name] ?? [], undefined, provider);
    };
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: log.emit, createModel, sandbox: null });
    const run = async (start: () => Promise<void>) => {
      const ended = log.next("run_end");
      await start();
      return ended;
    };
    const { id } = await host.createSession(workspace);
    await run(() => host.send(id, "hello"));
    expect(await run(() => host.setSessionModel(id, "openai-compatible", "model-b"))).toMatchObject({ result: { stopReason: "end_turn", turns: 0 }, error: null });
    expect(await host.openSession(id)).toMatchObject({ provider: "openai-compatible", model: "model-b" });
    await run(() => host.send(id, "go on"));
    expect((await host.openSession(id)).items.at(-1)).toEqual({ type: "assistant", text: "Carrying on." });
    await expect(host.setSessionModel(id, "openai-compatible", "  ")).rejects.toThrow(/Choose a model/);

    const reopened = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: () => {}, createModel, sandbox: null });
    expect(await reopened.openSession(id)).toMatchObject({ model: "model-b" });
    expect(made.at(-1)).toBe("openai-compatible/model-b");
  });
});

describe("branching a task", () => {
  it("makes a new task with the conversation as it was before a message, and leaves the first as it is", async () => {
    const dataDir = await tempDir("neobot-home-");
    const workspace = await tempDir();
    const log = new EventLog();
    const requests: ModelTurnRequest[] = [];
    const replies = ["One.", "Two.", "Two, another way."];
    const model: ModelClient = {
      provider: "anthropic",
      name: "scripted",
      turn: async (request) => {
        requests.push({ ...request, messages: structuredClone(request.messages) });
        return reply([text(replies.shift() ?? "")], used(10, 5));
      },
    };
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: log.emit, createModel: () => model, sandbox: null });
    const say = async (id: string, prompt: string) => {
      const ended = log.next("run_end");
      await host.send(id, prompt);
      await ended;
    };
    const { id } = await host.createSession(workspace);
    await say(id, "first question");
    await say(id, "second question");
    const original = await host.openSession(id);
    expect(original.items.map((i) => (i.type === "user" ? i.at : i.type))).toEqual([0, "assistant", 2, "assistant"]);

    const branch = await host.forkSession(id, 2);
    expect(branch.id).not.toBe(id);
    expect(branch).toMatchObject({ title: "first question", workspace, model: "scripted" });
    expect(branch.items).toEqual([{ type: "user", text: "first question", at: 0 }, { type: "assistant", text: "One." }]);
    expect((await host.listSessions()).map((s) => s.id).sort()).toEqual([branch.id, id].sort());

    await say(branch.id, "second question, put differently");
    expect(requests.at(-1)?.messages).toHaveLength(3);
    expect(requests.at(-1)?.messages.slice(0, 2)).toEqual(requests[1]?.messages.slice(0, 2));
    expect((await host.openSession(id)).items).toEqual(original.items);

    for (const bad of [0, 1, 3, 99, 1.5]) await expect(host.forkSession(id, bad)).rejects.toThrow(/only branch off before one of your messages/);
  });
});
