import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent, PermissionDecision, PermissionRequest } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { AgentSession, type Message, PermissionPolicy } from "../src";
import { PLAN_MODE_OFF, PLAN_MODE_ON } from "../src/tools/plan";
import { ScriptedModel, tempDir, text, toolUse, turn } from "./helpers";

const texts = (message: Message | undefined) =>
  (Array.isArray(message?.content) ? message.content : []).flatMap((b) => (b.type === "text" ? [b.text] : []));
const results = (message: Message | undefined) =>
  (Array.isArray(message?.content) ? message.content : []).flatMap((b) => (b.type === "tool_result" ? [String(b.content)] : []));

async function setup(model: ScriptedModel, answers: PermissionDecision[] = []) {
  const workspace = await tempDir();
  const dataDir = await tempDir("neobot-home-");
  const events: AgentEvent[] = [];
  const asked: PermissionRequest[] = [];
  const session = await AgentSession.create({
    model,
    workspace,
    dataDir,
    sandbox: null,
    permissionMode: "accept-edits",
    onEvent: (e) => events.push(e),
    approver: async (request) => {
      asked.push(request);
      return answers.shift() ?? "deny";
    },
  });
  return { session, workspace, dataDir, events, asked };
}

describe("plan mode", () => {
  it("refuses whatever would change something, lets reading through, and tells the model with its message", async () => {
    const model = new ScriptedModel([
      turn(
        [
          toolUse("t1", "write_file", { path: "a.txt", content: "x" }),
          toolUse("t2", "bash", { command: "rm -rf build" }),
          toolUse("t3", "bash", { command: "ls" }),
          toolUse("t4", "read_file", { path: "README.md" }),
        ],
        "tool_use",
      ),
      turn([text("Here is what I found.")]),
    ]);
    const { session, workspace, asked } = await setup(model);
    await writeFile(path.join(workspace, "README.md"), "# Demo\n");
    session.permissions.mode = "plan";
    await session.send("how would you add tests?");

    expect(texts(model.requests[0]?.messages[0]).slice(-2)).toEqual(["how would you add tests?", PLAN_MODE_ON]);
    const [write, remove, list, read] = results(model.requests[1]?.messages.at(-1));
    expect(write).toMatch(/^Not run: plan mode is on, and this would change something \(write a\.txt\)/);
    expect(remove).toMatch(/^Not run: plan mode is on/);
    expect(list).toContain("README.md");
    expect(read).toContain("# Demo");
    expect(existsSync(path.join(workspace, "a.txt"))).toBe(false);
    expect(asked).toEqual([]);
    expect(session.items().map((i) => (i.type === "user" ? i.text : i.type))).toEqual(["how would you add tests?", "tool", "tool", "tool", "tool", "assistant"]);
  });

  it("shows the plan, and on approval goes back to the mode it had and gets to work", async () => {
    const plan = "## Plan\n1. Add `a.txt`\n2. Run the tests";
    const model = new ScriptedModel([
      turn([text("I have a plan."), toolUse("p1", "present_plan", { plan })], "tool_use"),
      turn([toolUse("t1", "write_file", { path: "a.txt", content: "x\n" })], "tool_use"),
      turn([text("Done.")]),
      turn([text("Next.")]),
    ]);
    const { session, workspace, asked, events } = await setup(model, ["allow"]);
    session.permissions.mode = "plan";
    await session.send("add a file");

    expect(asked).toEqual([{ toolName: "present_plan", kind: "plan", summary: "present a plan", target: plan, canAllowAlways: false }]);
    expect(events.filter((e) => e.type === "plan" || e.type === "permission_mode")).toEqual([
      { type: "plan", text: plan },
      { type: "permission_mode", mode: "accept-edits" },
    ]);
    expect(session.permissions.mode).toBe("accept-edits");
    expect(results(model.requests[1]?.messages.at(-1))).toEqual(["The user approved the plan, and plan mode is off. Carry the plan out now."]);
    expect(existsSync(path.join(workspace, "a.txt"))).toBe(true);
    expect(session.items().map((i) => i.type)).toEqual(["user", "assistant", "plan", "tool", "assistant"]);
    expect(session.items()[2]).toEqual({ type: "plan", text: plan });

    await session.send("and now?");
    expect(texts(model.requests[3]?.messages.at(-1))).toEqual(["and now?"]);
  });

  it("stays in plan mode when the plan is not approved, and says when the user turns it off themselves", async () => {
    const model = new ScriptedModel([
      turn([toolUse("p1", "present_plan", { plan: "Do it all at once." })], "tool_use"),
      turn([text("What should I change?")]),
      turn([text("Understood.")]),
      turn([toolUse("p2", "present_plan", { plan: "Not needed." })], "tool_use"),
      turn([text("Carrying on.")]),
    ]);
    const { session, dataDir, workspace, asked } = await setup(model, ["deny"]);
    session.permissions.mode = "plan";
    await session.send("plan it");
    expect(results(model.requests[1]?.messages.at(-1))[0]).toMatch(/^The user did not approve this plan\. Plan mode is still on/);
    expect(session.permissions.mode).toBe("plan");

    session.permissions.mode = "ask";
    await session.send("never mind, just do it");
    expect(texts(model.requests[2]?.messages.at(-1))).toEqual(["never mind, just do it", PLAN_MODE_OFF]);
    await session.send("go on");
    expect(texts(model.requests[3]?.messages.at(-1))).toEqual(["go on"]);
    expect(results(model.requests[4]?.messages.at(-1))).toEqual(["Plan mode is not on, so there is nothing to approve. Carry on with the work."]);
    expect(asked).toHaveLength(1);
    expect(session.items().filter((i) => i.type === "user").map((i) => i.type === "user" && i.text)).toEqual(["plan it", "never mind, just do it", "go on"]);

    const reopened = await AgentSession.create({ model: new ScriptedModel([turn([text("Hi.")])]), workspace, dataDir, sandbox: null, resumeSessionId: session.id });
    await reopened.send("still there?");
    expect(reopened.items().at(-2)).toMatchObject({ type: "user", text: "still there?" });
  });

  it("knows the plan-mode note of a conversation saved in an earlier wording", async () => {
    const earlier =
      "<plan-mode>\nPlan mode is on. Investigate only: read files, search, read the web, and run commands that change nothing. " +
      "A call that would change a file or anything else is refused. Work out how to do what the user asks, and ask them in " +
      "plain text about anything only they can decide. When the plan is ready, call present_plan with it; the user then " +
      "approves it or asks for changes. Do not start on the work before they approve.\n</plan-mode>";
    const { session, dataDir, workspace } = await setup(new ScriptedModel([turn([text("Looking.")])]));
    session.permissions.mode = "plan";
    await session.send("plan it");
    const file = path.join(dataDir, "sessions", session.id, "transcript.jsonl");
    const saved = await readFile(file, "utf8");
    const inJson = (s: string) => JSON.stringify(s).slice(1, -1);
    expect(saved).toContain(inJson(PLAN_MODE_ON));
    await writeFile(file, saved.replace(inJson(PLAN_MODE_ON), inJson(earlier)));

    const model = new ScriptedModel([turn([text("Doing it.")])]);
    const reopened = await AgentSession.create({ model, workspace, dataDir, sandbox: null, resumeSessionId: session.id });
    expect(reopened.items().filter((i) => i.type === "user").map((i) => i.type === "user" && i.text)).toEqual(["plan it"]);
    reopened.permissions.mode = "ask";
    await reopened.send("go ahead");
    expect(texts(model.requests[0]?.messages.at(-1))).toEqual(["go ahead", PLAN_MODE_OFF]);
  });

  it("remembers the mode to go back to, and never lets a plan through without the user", async () => {
    const policy = new PermissionPolicy("plan");
    expect(policy.leavePlan()).toBe("ask");
    policy.mode = "bypass";
    policy.mode = "plan";
    policy.mode = "plan";
    expect(policy.refusal({ kind: "edit", paths: [], summary: "edit a", target: "a" })).toMatch(/plan mode is on/);
    expect(policy.refusal({ kind: "exec", paths: [], summary: "ls", target: "ls", readOnly: true })).toBeNull();
    expect(policy.refusal({ kind: "web", paths: [], summary: "read x", target: "x" })).toBeNull();
    expect(policy.leavePlan()).toBe("bypass");
    expect(policy.refusal({ kind: "edit", paths: [], summary: "edit a", target: "a" })).toBeNull();
    const workspace = { readable: async () => true, contains: async () => true } as never;
    expect(await policy.needsApproval({ kind: "plan", paths: [], summary: "present a plan", target: "p" }, workspace)).toBe(true);
  });
});
