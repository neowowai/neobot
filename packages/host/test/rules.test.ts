import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PermissionDecision } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { HostService, MemorySecretStore } from "../src";
import { PermissionRules } from "../src/rules";
import { EventLog, ScriptedModel, tempDir, text, toolUse, turn } from "./helpers";

const command = (id: string, line: string) => turn([toolUse(id, "bash", { command: line })], "tool_use");

/** A host that answers every permission request with the next of `answers`, and records what was asked. */
async function setup(turns: ReturnType<typeof turn>[], answers: PermissionDecision[], dataDir?: string) {
  const home = dataDir ?? (await tempDir("neobot-home-"));
  const log = new EventLog();
  const asked: string[] = [];
  const host: HostService = new HostService({
    dataDir: home,
    secrets: new MemorySecretStore(),
    sandbox: null,
    createModel: () => new ScriptedModel(turns),
    emit: (event) => {
      log.emit(event);
      if (event.type !== "permission_request") return;
      asked.push(event.request.summary);
      void host.answerPermission(event.requestId, answers.shift() ?? "deny");
    },
  });
  const run = async (sessionId: string, prompt: string) => {
    const ended = log.next("run_end");
    await host.send(sessionId, prompt);
    await ended;
  };
  return { host, home, asked, run };
}

describe("what the user always allows", () => {
  it("is kept for the project, so a later task there does not ask again, and another project still does", async () => {
    const workspace = await tempDir();
    const elsewhere = await tempDir();
    const first = await setup([command("t1", "touch a.txt"), turn([text("Done.")])], ["allow-always"]);
    const one = await first.host.createSession(workspace);
    await first.run(one.id, "touch it");
    expect(first.asked).toEqual(["touch a.txt"]);
    expect(await first.host.listPermissionRules()).toEqual([{ workspace, rules: ["bash:touch"] }]);
    expect(JSON.parse(await readFile(path.join(first.home, "permissions.json"), "utf8"))).toEqual({ [workspace]: ["bash:touch"] });

    const later = await setup(
      [command("t2", "touch b.txt"), turn([text("Done.")]), command("t3", "touch c.txt"), turn([text("Refused.")])],
      [],
      first.home,
    );
    const two = await later.host.createSession(workspace);
    await later.run(two.id, "touch another");
    expect(later.asked).toEqual([]);
    const other = await later.host.createSession(elsewhere);
    await later.run(other.id, "touch here too");
    expect(later.asked).toEqual(["touch c.txt"]);
  });

  it("can be taken back, also from a task that is open", async () => {
    const workspace = await tempDir();
    const { host, asked, run } = await setup(
      [command("t1", "touch a.txt"), turn([text("One.")]), command("t2", "touch b.txt"), turn([text("Two.")]), command("t3", "touch c.txt"), turn([text("Three.")])],
      ["allow-always", "deny"],
    );
    const { id } = await host.createSession(workspace);
    await run(id, "first");
    await run(id, "second");
    expect(asked).toEqual(["touch a.txt"]);

    expect(await host.removePermissionRule(workspace, "bash:touch")).toEqual([]);
    await run(id, "third");
    expect(asked).toEqual(["touch a.txt", "touch c.txt"]);
    expect(await host.removePermissionRule(workspace, "bash:never-there")).toEqual([]);
  });

  it("survives a file that is damaged or written by hand, and adds without losing what is there", async () => {
    const home = await tempDir("neobot-home-");
    await writeFile(path.join(home, "permissions.json"), JSON.stringify({ "/code/app": ["web:docs.example.com", 7, "", "web:docs.example.com"], "/code/blog": "all" }));
    const rules = new PermissionRules(home);
    expect(await rules.list()).toEqual([{ workspace: "/code/app", rules: ["web:docs.example.com"] }]);
    await Promise.all([rules.add("/code/app", "bash:npm test"), rules.add("/code/blog", "computer:notes"), rules.add("/code/app", "bash:npm test")]);
    expect(await new PermissionRules(home).list()).toEqual([
      { workspace: "/code/app", rules: ["web:docs.example.com", "bash:npm test"] },
      { workspace: "/code/blog", rules: ["computer:notes"] },
    ]);

    await writeFile(path.join(home, "permissions.json"), "{ not json");
    expect(await new PermissionRules(home).of("/code/app")).toEqual([]);
  });
});

describe("a task's permission mode", () => {
  it("is the one it was left in when the task is opened again", async () => {
    const workspace = await tempDir();
    const first = await setup([turn([text("Hi.")])], []);
    const { id, permissionMode } = await first.host.createSession(workspace);
    expect(permissionMode).toBe("ask");
    await first.run(id, "hello");
    await first.host.setPermissionMode(id, "accept-edits");

    const reopened = await setup([], [], first.home);
    expect((await reopened.host.openSession(id)).permissionMode).toBe("accept-edits");
  });

  it("is saved when the task changes it on the way, as an approved plan does", async () => {
    const workspace = await tempDir();
    const first = await setup([turn([toolUse("p1", "present_plan", { plan: "Do the thing." })], "tool_use"), turn([text("Done.")])], ["allow"]);
    const { id } = await first.host.createSession(workspace);
    await first.host.setPermissionMode(id, "plan");
    await first.run(id, "plan it");
    expect((await first.host.openSession(id)).permissionMode).toBe("ask");

    const reopened = await setup([], [], first.home);
    expect((await reopened.host.openSession(id)).permissionMode).toBe("ask");
  });
});
