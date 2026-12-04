import { existsSync } from "node:fs";
import path from "node:path";
import type { AgentEvent } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { AgentSession, HostService, MemorySecretStore, type Message, type ModelClient, type ModelTurn, type ModelTurnRequest } from "../src";
import { EventLog, tempDir, text, toolUse, turn } from "./helpers";

/** Each step sees the request and may act before it answers, as a user does while the model works. */
class LiveModel implements ModelClient {
  readonly provider = "anthropic";
  readonly name = "live";
  readonly requests: ModelTurnRequest[] = [];

  constructor(private readonly steps: ((request: ModelTurnRequest) => ModelTurn | Promise<ModelTurn>)[]) {}

  async turn(request: ModelTurnRequest): Promise<ModelTurn> {
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const next = this.steps.shift();
    if (!next) throw new Error("LiveModel ran out of steps");
    return next(request);
  }
}

const blocks = (message: Message | undefined) => (Array.isArray(message?.content) ? message.content : []);

async function setup(steps: (session: () => AgentSession) => ConstructorParameters<typeof LiveModel>[0]) {
  const events: AgentEvent[] = [];
  let session!: AgentSession;
  const model = new LiveModel(steps(() => session));
  session = await AgentSession.create({
    model,
    workspace: await tempDir(),
    dataDir: await tempDir("neobot-home-"),
    permissionMode: "bypass",
    onEvent: (e) => events.push(e),
  });
  return { session, model, events };
}

describe("a message sent while the agent is working", () => {
  it("reaches the model with the results of the tools that were running", async () => {
    const { session, model, events } = await setup((session) => [
      () => {
        expect(session().enqueue("q1", "also count them")).toBe(true);
        expect(session().queued).toEqual([{ id: "q1", text: "also count them" }]);
        return turn([toolUse("t1", "glob", { pattern: "*" })], "tool_use");
      },
      () => turn([text("None, so zero.")]),
    ]);
    expect(await session.send("list files")).toMatchObject({ stopReason: "end_turn", turns: 2 });

    const delivered = blocks(model.requests[1]?.messages.at(-1));
    expect(delivered.map((b) => b.type)).toEqual(["tool_result", "text"]);
    expect(delivered[1]).toEqual({ type: "text", text: "also count them" });
    expect(events.filter((e) => e.type === "user_message")).toEqual([{ type: "user_message", id: "q1", text: "also count them" }]);
    expect(session.items().map((i) => (i.type === "user" || i.type === "assistant" ? i.text : i.type))).toEqual([
      "list files",
      "tool",
      "also count them",
      "None, so zero.",
    ]);
    expect(session.queued).toEqual([]);
  });

  it("follows the reply when no tools are running, in the order sent, as part of the same run", async () => {
    const { session, model } = await setup((session) => [
      () => {
        session().enqueue("q1", "second");
        session().enqueue("q2", "third");
        return turn([text("First done.")]);
      },
      () => turn([text("Both done.")]),
    ]);
    expect(await session.send("first")).toMatchObject({ stopReason: "end_turn", finalText: "Both done.", turns: 2 });
    expect(session.history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(blocks(model.requests[1]?.messages.at(-1))).toEqual([
      { type: "text", text: "second" },
      { type: "text", text: "third" },
    ]);
  });

  it("can be taken back while it waits, and is not taken at all by an idle session", async () => {
    const { session, model } = await setup((session) => [
      () => {
        session().enqueue("q1", "never mind");
        expect(session().withdraw("q1")).toBe(true);
        expect(session().withdraw("q1")).toBe(false);
        return turn([text("Done.")]);
      },
    ]);
    expect(session.enqueue("q0", "too early")).toBe(false);
    await session.send("first");
    expect(model.requests).toHaveLength(1);
    expect(session.history).toHaveLength(2);
  });

  it("is dropped when the run is stopped before it could be delivered", async () => {
    const stop = new AbortController();
    const { session, events } = await setup((session) => [
      () => {
        session().enqueue("q1", "and then this");
        stop.abort();
        return turn([toolUse("t1", "glob", { pattern: "*" })], "tool_use");
      },
    ]);
    expect(await session.send("first", stop.signal)).toMatchObject({ stopReason: "aborted" });
    expect(session.queued).toEqual([]);
    expect(events.some((e) => e.type === "user_message")).toBe(false);
    expect(JSON.stringify(session.history)).not.toContain("and then this");
  });
});

describe("tasks in the host", () => {
  /** A host whose model answers each turn only when the test lets it. */
  async function setupHost() {
    const dataDir = await tempDir("neobot-home-");
    const workspace = await tempDir();
    const log = new EventLog();
    const gates: (() => void)[] = [];
    const requests: ModelTurnRequest[] = [];
    const model: ModelClient = {
      provider: "anthropic",
      name: "gated",
      turn: (request) => {
        requests.push({ ...request, messages: structuredClone(request.messages) });
        return new Promise<ModelTurn>((resolve, reject) => {
          request.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
          gates.push(() => resolve(turn([text(`Reply ${requests.length}.`)])));
        });
      },
    };
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: log.emit, createModel: () => model });
    const release = async () => {
      while (gates.length === 0) await new Promise((resolve) => setTimeout(resolve, 5));
      gates.shift()?.();
    };
    return { host, log, dataDir, workspace, requests, release };
  }

  it("queues a message sent to a working task, shows it as waiting, and lets it be withdrawn", async () => {
    const { host, log, workspace, requests, release } = await setupHost();
    const { id } = await host.createSession(workspace);
    const ended = log.next("run_end");
    await host.send(id, "first");
    await host.send(id, "second", { id: "m2" });
    await host.send(id, "third", { id: "m3" });
    expect((await host.openSession(id)).queued).toEqual([
      { id: "m2", text: "second" },
      { id: "m3", text: "third" },
    ]);
    expect(await host.withdraw(id, "m2")).toBe(true);
    expect(await host.withdraw(id, "m2")).toBe(false);
    await release();
    await release();
    expect(await ended).toMatchObject({ result: { stopReason: "end_turn", finalText: "Reply 2.", turns: 2 } });
    expect(JSON.stringify(requests[1]?.messages.at(-1))).toContain("third");
    expect(JSON.stringify(requests[1]?.messages)).not.toContain("second");
    expect(log.events.filter((e) => e.type === "agent" && e.event.type === "user_message")).toHaveLength(1);
    expect((await host.openSession(id)).queued).toEqual([]);
  });

  it("renames and archives a task, open or not, without changing when it was last worked on", async () => {
    const { host, log, dataDir, workspace, release } = await setupHost();
    const { id } = await host.createSession(workspace);
    const ended = log.next("run_end");
    await host.send(id, "hello there");
    await release();
    await ended;
    const [before] = await host.listSessions();

    expect(await host.renameSession(id, "  Greeting \n test  ")).toMatchObject({ title: "Greeting test", updatedAt: before?.updatedAt });
    await expect(host.renameSession(id, "   ")).rejects.toThrow(/Give the task a name/);
    expect(await host.setSessionArchived(id, true)).toMatchObject({ archived: true });
    expect(await host.listSessions()).toMatchObject([{ id, title: "Greeting test", archived: true }]);

    const other = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: () => {} });
    expect(await other.setSessionArchived(id, false)).not.toHaveProperty("archived");
    expect(await other.renameSession(id, "Renamed while closed")).toMatchObject({ title: "Renamed while closed" });
    expect((await other.listSessions())[0]).toMatchObject({ title: "Renamed while closed" });
    await expect(other.renameSession("no-such-session", "x")).rejects.toThrow(/no longer exists/);
  });

  it("deletes a task for good, stopping it first, and takes it out of its section", async () => {
    const { host, log, dataDir, workspace } = await setupHost();
    const { id } = await host.createSession(workspace);
    const sessionDir = path.join(dataDir, "sessions", id);
    await host.updateSettings({ sidebar: { groupBy: "folder", sortBy: "updated", limit: 10, sections: [{ id: "s1", name: "Review", sessionIds: [id, "other"] }] } });
    await host.send(id, "work on this");
    expect(existsSync(sessionDir)).toBe(true);

    await host.deleteSession(id);
    expect(existsSync(sessionDir)).toBe(false);
    expect(log.events.map((e) => e.type).slice(-3)).toEqual(["run_end", "session_updated", "session_deleted"]);
    expect((await host.getSettings()).sidebar.sections[0]?.sessionIds).toEqual(["other"]);
    expect(await host.listSessions()).toEqual([]);
    await expect(host.openSession(id)).rejects.toThrow(/no longer exists/);
    await expect(host.deleteSession(id)).rejects.toThrow(/no longer exists/);
    await expect(host.deleteSession("../../etc")).rejects.toThrow(/no longer exists/);
    expect(existsSync(workspace)).toBe(true);
  });
});

describe("searching tasks", () => {
  it("finds a task by its title or by what was said in it, with the words around the match", async () => {
    const dataDir = await tempDir("neobot-home-");
    const workspace = await tempDir();
    const log = new EventLog();
    const replies = ["I moved the retry logic into `fetchWithBackoff`, which now waits 2, 4 and 8 seconds.", "The logo is 512 pixels wide.", "Done."];
    const model: ModelClient = { provider: "anthropic", name: "scripted", turn: async () => turn([text(replies.shift() ?? "")]) };
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: log.emit, createModel: () => model, sandbox: null });
    const say = async (prompt: string) => {
      const { id } = await host.createSession(workspace);
      const ended = log.next("run_end");
      await host.send(id, prompt);
      await ended;
      return id;
    };
    const retries = await say("Why do uploads fail on a slow network?");
    const logo = await say("How wide is the logo?");
    const backoff = await say("Rename the Backoff helper");
    await host.setSessionArchived(logo, true);

    expect((await host.searchSessions("BACKOFF")).map((m) => [m.session.id, m.excerpt])).toEqual([
      [backoff, null],
      [retries, "I moved the retry logic into `fetchWithBackoff`, which now waits 2, 4 and 8 seconds."],
    ]);
    expect(await host.searchSessions("512 pixels")).toMatchObject([{ session: { id: logo, archived: true }, excerpt: "The logo is 512 pixels wide." }]);
    expect((await host.searchSessions("slow network"))[0]).toMatchObject({ session: { id: retries }, excerpt: null });
    // What is in the conversation for the model only is not something anyone said.
    expect(await host.searchSessions("Working directory")).toEqual([]);
    expect(await host.searchSessions("b")).toEqual([]);
    expect(await host.searchSessions("no such words anywhere")).toEqual([]);
  });
});
