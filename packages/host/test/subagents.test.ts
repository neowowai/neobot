import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent, PermissionDecision, PermissionRequest } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { AgentSession, type Message, type ModelClient, type ModelTurn, type ModelTurnRequest } from "../src";
import { forSubAgents, SUBAGENT_PROMPT } from "../src/tools/agent";
import { PLAN_MODE_SUBAGENT } from "../src/tools/plan";
import { tempDir, text, toolUse, turn } from "./helpers";

const texts = (message: Message | undefined) =>
  (Array.isArray(message?.content) ? message.content : []).flatMap((b) => (b.type === "text" ? [b.text] : []));
const results = (message: Message | undefined) =>
  (Array.isArray(message?.content) ? message.content : []).flatMap((b) => (b.type === "tool_result" ? [{ text: String(b.content), error: b.is_error === true }] : []));

/** What a request is for: the lead's, or the sub-agent whose task contains `task`. */
interface Seen {
  request: ModelTurnRequest;
  sub: boolean;
  /** The sub-agent's task, or the lead's first message. */
  task: string;
  /** Model turns this conversation has had before this one. */
  turnsSoFar: number;
}

/** One model for the lead and its sub-agents, as in the app: `answer` tells them apart by the request. */
class SharedModel implements ModelClient {
  readonly provider = "anthropic";
  readonly name = "shared";
  readonly seen: Seen[] = [];

  constructor(private readonly answer: (seen: Seen) => ModelTurn | Promise<ModelTurn>) {}

  async turn(request: ModelTurnRequest): Promise<ModelTurn> {
    const seen: Seen = {
      request: { ...request, messages: structuredClone(request.messages) },
      sub: request.system === SUBAGENT_PROMPT,
      task: texts(request.messages[0]).at(-1) ?? "",
      turnsSoFar: request.messages.filter((m) => m.role === "assistant").length,
    };
    this.seen.push(seen);
    return this.answer(seen);
  }
}

async function setup(model: ModelClient, extra: Partial<Parameters<typeof AgentSession.create>[0]> = {}) {
  const workspace = await tempDir();
  const dataDir = await tempDir("neobot-home-");
  const events: AgentEvent[] = [];
  const session = await AgentSession.create({ model, workspace, dataDir, sandbox: null, permissionMode: "bypass", onEvent: (e) => events.push(e), ...extra });
  return { session, workspace, events };
}

const delegate = (id: string, description: string, prompt: string) => toolUse(id, "agent", { description, prompt });

describe("sub-agents", () => {
  it("run at the same time in contexts of their own, and only their reports reach the lead", async () => {
    let started = 0;
    let bothStarted: () => void = () => {};
    const together = new Promise<void>((resolve) => (bothStarted = resolve));
    const model = new SharedModel(async ({ sub, task, turnsSoFar }) => {
      if (!sub) {
        return turnsSoFar === 0
          ? turn([text("Splitting this up."), delegate("a1", "Write the note", "Write note.txt with the word done."), delegate("a2", "Count the uses", "Count uses of foo.")], "tool_use")
          : turn([text("Both are finished.")]);
      }
      if (turnsSoFar === 0) {
        // Neither goes on until both have started: run one after the other, this would never resolve.
        if (++started === 2) bothStarted();
        await together;
      }
      if (task.includes("note.txt")) {
        return turnsSoFar === 0 ? turn([toolUse("w1", "write_file", { path: "note.txt", content: "done\n" })], "tool_use") : turn([text("Wrote note.txt.")]);
      }
      return turn([text("foo is used 3 times.")]);
    });
    const { session, workspace, events } = await setup(model);
    expect(await session.send("do both")).toMatchObject({ stopReason: "end_turn", finalText: "Both are finished.", turns: 2 });

    const leadSecond = model.seen.filter((s) => !s.sub)[1];
    expect(results(leadSecond?.request.messages.at(-1))).toEqual([
      { text: "Wrote note.txt.", error: false },
      { text: "foo is used 3 times.", error: false },
    ]);
    expect(session.history).toHaveLength(4);
    expect(JSON.stringify(session.history)).not.toContain("write_file");

    const first = model.seen.find((s) => s.sub && s.task.includes("note.txt"));
    expect(first?.request.messages).toHaveLength(1);
    expect(texts(first?.request.messages[0])[0]).toContain("<environment>");
    expect(JSON.stringify(first?.request.messages)).not.toContain("do both");
    const offered = first?.request.tools.map((t) => t.name) ?? [];
    expect(offered).toEqual(expect.arrayContaining(["bash", "edit_file", "read_file", "web_fetch", "write_file"]));
    for (const withheld of ["agent", "present_plan", "todo_write"]) expect(offered).not.toContain(withheld);

    expect(events.filter((e) => e.type === "tool_progress")).toEqual([{ type: "tool_progress", id: "a1", text: "write note.txt" }]);
    expect(events.filter((e) => e.type === "tool_start").map((e) => e.type === "tool_start" && e.name)).toEqual(["agent", "agent"]);
    expect(session.items().map((i) => (i.type === "tool" ? `${i.name}:${i.target}:${i.preview}` : i.type))).toEqual([
      "user",
      "assistant",
      "agent:Write the note:Wrote note.txt.",
      "agent:Count the uses:foo is used 3 times.",
      "assistant",
    ]);
    const saved = await readFile(path.join(session.sessionDir, "agents", "a1", "transcript.jsonl"), "utf8");
    expect(saved.trim().split("\n")).toHaveLength(4);

    expect(await readFile(path.join(workspace, "note.txt"), "utf8")).toBe("done\n");
    expect(await session.undo()).toMatchObject({ files: [path.join(workspace, "note.txt")] });
    expect(existsSync(path.join(workspace, "note.txt"))).toBe(false);
  });

  it("work under the lead's permissions: the same questions to the user, the same answers remembered", async () => {
    const model = new SharedModel(({ sub, turnsSoFar }) => {
      if (!sub) return turnsSoFar === 0 ? turn([delegate("a1", "Edit twice", "Write a.txt and b.txt.")], "tool_use") : turn([text("Done.")]);
      if (turnsSoFar === 0) return turn([toolUse("w1", "write_file", { path: "a.txt", content: "a\n" })], "tool_use");
      if (turnsSoFar === 1) return turn([toolUse("w2", "write_file", { path: "b.txt", content: "b\n" })], "tool_use");
      return turn([text("Wrote one of the two.")]);
    });
    const asked: PermissionRequest[] = [];
    const answers: PermissionDecision[] = ["deny", "allow-always"];
    const { session, workspace } = await setup(model, {
      permissionMode: "ask",
      approver: async (request) => {
        asked.push(request);
        return answers.shift() ?? "deny";
      },
    });
    await session.send("edit");
    expect(asked.map((r) => r.summary)).toEqual(["write a.txt", "write b.txt"]);
    expect(existsSync(path.join(workspace, "a.txt"))).toBe(false);
    expect(existsSync(path.join(workspace, "b.txt"))).toBe(true);
    expect(session.permissions.mode).toBe("accept-edits");
    const refused = model.seen.filter((s) => s.sub)[1];
    expect(results(refused?.request.messages.at(-1))).toEqual([{ text: "The user did not allow: write a.txt", error: true }]);
  });

  it("only investigate while the lead is in plan mode", async () => {
    const model = new SharedModel(({ sub, turnsSoFar }) => {
      if (!sub) return turnsSoFar === 0 ? turn([delegate("a1", "Look around", "Try to write x.txt.")], "tool_use") : turn([text("Noted.")]);
      return turnsSoFar === 0 ? turn([toolUse("w1", "write_file", { path: "x.txt", content: "x" })], "tool_use") : turn([text("Could not write: plan mode.")]);
    });
    const { session, workspace } = await setup(model, { permissionMode: "ask" });
    session.permissions.mode = "plan";
    await session.send("plan it");
    const sub = model.seen.filter((s) => s.sub);
    expect(texts(sub[0]?.request.messages[0]).at(-1)).toBe(PLAN_MODE_SUBAGENT);
    expect(results(sub[1]?.request.messages.at(-1))[0]?.text).toMatch(/^Not run: plan mode is on/);
    expect(existsSync(path.join(workspace, "x.txt"))).toBe(false);
  });

  it("tell the lead when one fails or is cut short, and the lead goes on", async () => {
    const stop = new AbortController();
    const model = new SharedModel(({ sub, task, turnsSoFar }) => {
      if (!sub) {
        if (turnsSoFar === 0) return turn([delegate("a1", "Breaks", "This one breaks."), delegate("a2", "Runs out", "This one never ends.")], "tool_use");
        return turn([text("Carrying on without them.")]);
      }
      if (task.includes("breaks")) throw new Error("upstream unavailable");
      return turn([text("Still going."), toolUse(`g${turnsSoFar}`, "glob", { pattern: "*" })], "tool_use");
    });
    const { session } = await setup(model, { maxTurns: 300 });
    expect(await session.send("try", stop.signal)).toMatchObject({ finalText: "Carrying on without them." });
    const [broke, ranOut] = results(model.seen.filter((s) => !s.sub)[1]?.request.messages.at(-1));
    expect(broke).toEqual({ text: "agent failed: upstream unavailable", error: true });
    expect(ranOut?.text).toMatch(/^Still going\.\n\n\[The sub-agent did not finish: it stopped early \(max_turns\)\. Its 100 turns are saved in .*agents\/a2\.\]$/);
    expect(ranOut?.error).toBe(false);
  });

  it("wait their turn when more are started than may work at once", async () => {
    let working = 0;
    let most = 0;
    const model = new SharedModel(async ({ sub, turnsSoFar }) => {
      if (!sub) {
        if (turnsSoFar > 0) return turn([text("All back.")]);
        return turn(Array.from({ length: 7 }, (_, i) => delegate(`a${i}`, `Part ${i}`, `Do part ${i}.`)), "tool_use");
      }
      most = Math.max(most, ++working);
      await new Promise((resolve) => setTimeout(resolve, 20));
      working--;
      return turn([text("Part done.")]);
    });
    const { session } = await setup(model);
    await session.send("seven parts");
    expect(most).toBe(4);
    expect(results(model.seen.filter((s) => !s.sub)[1]?.request.messages.at(-1))).toHaveLength(7);
  });

  it("are kept from the lead's bookkeeping, from starting more of themselves, and from what only one agent can drive", () => {
    expect(["bash", "read_file", "web_search", "mcp__notes__search", "skill"].every(forSubAgents)).toBe(true);
    expect(["agent", "present_plan", "todo_write", "computer", "computer_apps", "browser_click", "browser_navigate"].some(forSubAgents)).toBe(false);
  });
});
