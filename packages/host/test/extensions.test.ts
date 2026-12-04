import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ConnectorInput, PermissionRequest } from "@neobot/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { AgentSession, HostService, type Message, MemorySecretStore } from "../src";
import { writeSkills } from "../src/extensions/builtin";
import { findSkills, parseSkillFile } from "../src/extensions/skills";
import type { ToolResultBlock } from "../src/model/types";
import { EventLog, ScriptedModel, tempDir, text, toolUse, turn } from "./helpers";

const FIXTURE = path.join(import.meta.dirname, "fixtures", "mcp-server.mjs");

async function writeSkill(dir: string, name: string, description: string, body = `Do ${name} things.`): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`);
}

function firstText(message: Message | undefined): string {
  const content = message?.content;
  if (!Array.isArray(content)) throw new Error("expected a content array");
  const block = content[0];
  return block?.type === "text" ? block.text : "";
}

function toolResults(message: Message | undefined) {
  const content = message?.content;
  if (!Array.isArray(content)) throw new Error("expected a content array");
  return content.filter((b) => b.type === "tool_result") as ToolResultBlock[];
}

describe("skills", () => {
  it("reads the front matter, including folded and quoted values", () => {
    const parsed = parseSkillFile('---\nname: "pdf: tools"\ndescription: >-\n  Fill PDF forms\n  and merge files.\n---\n\n# Steps\n');
    expect(parsed.meta).toEqual({ name: "pdf: tools", description: "Fill PDF forms and merge files." });
    expect(parsed.body).toBe("# Steps");
    expect(parseSkillFile("# No front matter")).toEqual({ meta: {}, body: "# No front matter" });
  });

  it("finds skills in order, prefixes a plugin's, and reports one without a description", async () => {
    // Only a plugin's root may itself be a skill; elsewhere deleting such a "skill" would delete every skill.
    const root = await tempDir();
    await writeSkill(path.join(root, "project", "lint"), "lint", "Project lint rules");
    await writeSkill(path.join(root, "user", "lint"), "lint", "Shadowed by the project's");
    await writeSkill(path.join(root, "user", "notes"), "notes", "");
    await writeSkill(path.join(root, "user"), "stray", "A SKILL.md loose in the user's skills folder is not a skill");
    await writeSkill(path.join(root, "plugin", "review"), "review", "Review a change");
    const skills = await findSkills(
      [
        { dir: path.join(root, "project"), source: "project", plugin: null },
        { dir: path.join(root, "user"), source: "user", plugin: null },
        { dir: path.join(root, "plugin"), source: "plugin", plugin: "kit" },
      ],
      new Set(["plugin/kit/review"]),
    );
    expect(skills.map((s) => [s.id, s.name, s.description, s.enabled, s.problem !== null])).toEqual([
      ["project/lint", "lint", "Project lint rules", true, false],
      ["user/notes", "notes", "", true, true],
      ["plugin/kit/review", "kit:review", "Review a change", false, false],
    ]);
  });

  it("lists skills in the first message, loads one with the skill tool, and reads its files without asking", async () => {
    const workspace = await tempDir();
    const dataDir = await tempDir("neobot-home-");
    const userSkill = path.join(dataDir, "skills", "release");
    await writeSkill(userSkill, "release", "Cut a release", "Run scripts/bump.sh, then tag.");
    await writeFile(path.join(userSkill, "checklist.md"), "1. bump\n2. tag\n");
    await writeSkill(path.join(workspace, ".claude", "skills", "style"), "style", "House style for docs");

    const model = new ScriptedModel([
      turn([toolUse("t1", "skill", { name: "release" }), toolUse("t2", "read_file", { path: path.join(userSkill, "checklist.md") })], "tool_use"),
      turn([toolUse("t3", "skill", { name: "nope" })], "tool_use"),
      turn([text("done")]),
    ]);
    const asked: PermissionRequest[] = [];
    const session = await AgentSession.create({
      model,
      workspace,
      dataDir,
      permissionMode: "ask",
      approver: async (request) => {
        asked.push(request);
        return "deny";
      },
    });
    await session.send("ship it");

    const first = firstText(session.history[0]);
    expect(first).toContain("<skills>");
    expect(first).toContain("- style: House style for docs");
    expect(first).toContain("- release: Cut a release");

    const [loaded, read] = toolResults(session.history[2]);
    expect(loaded?.is_error).toBeFalsy();
    expect(loaded?.content).toBe(`<skill name="release" folder="${userSkill}">\nRun scripts/bump.sh, then tag.\n</skill>`);
    expect(read?.is_error).toBeFalsy();
    expect(asked).toEqual([]);

    const [missing] = toolResults(session.history[4]);
    expect(missing?.is_error).toBe(true);
    expect(missing?.content).toContain("Available: style, release, web-design.");
  });

  it("comes with web-design, written into the data folder, which a skill of the same name replaces", async () => {
    const dataDir = await tempDir("neobot-home-");
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: () => {} });
    try {
      const folder = path.join(dataDir, "builtin-skills", "web-design");
      const [builtin] = await host.listSkills();
      expect(builtin).toEqual({
        id: "builtin/web-design",
        name: "web-design",
        description: expect.stringContaining("HTML page"),
        source: "builtin",
        plugin: null,
        path: folder,
        enabled: true,
        problem: null,
      });
      expect((await readdir(folder)).sort()).toEqual(["SKILL.md", "icons.md", "kit.css", "starter.html"]);
      const kit = await readFile(path.join(folder, "kit.css"), "utf8");
      expect(await readFile(path.join(folder, "starter.html"), "utf8")).toContain(`<style>\n${kit}</style>`);
      expect(await host.readSkill("builtin/web-design")).toContain("starter.html");

      await host.setSkillEnabled("builtin/web-design", false);
      expect((await host.listSkills()).map((s) => [s.id, s.enabled])).toEqual([["builtin/web-design", false]]);
      await expect(host.removeSkill("builtin/web-design")).rejects.toThrow("Only your own skills");

      await writeSkill(path.join(dataDir, "skills", "web-design"), "web-design", "My own style");
      expect((await host.listSkills()).map((s) => s.id)).toEqual(["user/web-design"]);
    } finally {
      host.dispose();
    }
  });

  it("puts a built-in skill back as shipped", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "retired"), { recursive: true });
    await mkdir(path.join(root, "style"), { recursive: true });
    await writeFile(path.join(root, "style", "SKILL.md"), "edited");
    await writeFile(path.join(root, "style", "stray.txt"), "left behind");
    await writeSkills(root, [{ folder: "style", files: { "SKILL.md": "shipped", "kit.css": "a {}" } }]);
    expect(await readdir(root)).toEqual(["style"]);
    expect((await readdir(path.join(root, "style"))).sort()).toEqual(["SKILL.md", "kit.css"]);
    expect(await readFile(path.join(root, "style", "SKILL.md"), "utf8")).toBe("shipped");
  });
});

describe("connectors", () => {
  const hosts: HostService[] = [];
  afterEach(() => {
    for (const host of hosts.splice(0)) host.dispose();
  });

  async function setup(turns: ReturnType<typeof turn>[], dataDir?: string) {
    const home = dataDir ?? (await tempDir("neobot-home-"));
    const workspace = await tempDir();
    const log = new EventLog();
    const model = new ScriptedModel(turns);
    const secrets = new MemorySecretStore();
    const host = new HostService({ dataDir: home, secrets, emit: log.emit, createModel: () => model });
    hosts.push(host);
    return { host, log, model, workspace, dataDir: home, secrets };
  }

  const echo: ConnectorInput = {
    name: "Echo",
    transport: "stdio",
    command: process.execPath,
    args: [FIXTURE],
    url: null,
    env: { GREETING: "hello" },
    headers: {},
  };

  it("keeps a connector's environment in the secret store and lists its tools when tested", async () => {
    const { host, dataDir, secrets } = await setup([]);
    const [saved] = await host.saveConnector(echo, null);
    expect(saved).toMatchObject({ name: "Echo", envNames: ["GREETING"], enabled: true, status: { state: "idle" } });
    expect(await readFile(path.join(dataDir, "extensions.json"), "utf8")).not.toContain("hello");
    expect(await secrets.get(`connector.${saved?.id}`)).toContain("hello");

    const tested = await host.testConnector(saved?.id ?? "");
    expect(tested.status).toEqual({
      state: "connected",
      tools: [
        { name: "echo", description: "Repeats the text after GREETING.", readOnly: true },
        { name: "shout", description: "Upper-cases the text.", readOnly: false },
        { name: "fail", description: "Always fails.", readOnly: false },
      ],
    });

    await host.saveConnector({ ...echo, env: { GREETING: null } }, saved?.id ?? "");
    expect(await secrets.get(`connector.${saved?.id}`)).toContain("hello");
  }, 20_000);

  it("gives a new task the connector's tools, asks before one that changes things, and keeps them after a restart", async () => {
    const turns = [
      turn([toolUse("t1", "mcp__Echo__echo", { text: "there" })], "tool_use"),
      turn([toolUse("t2", "mcp__Echo__shout", { text: "hey" })], "tool_use"),
      turn([toolUse("t3", "mcp__Echo__fail", {})], "tool_use"),
      turn([text("done")]),
    ];
    const { host, log, model, workspace, dataDir } = await setup(turns);
    const [saved] = await host.saveConnector(echo, null);
    const view = await host.createSession(workspace);
    expect(view.unavailableConnectors).toEqual([]);

    const asked = log.next("permission_request");
    let ended = log.next("run_end");
    await host.send(view.id, "go");
    const first = await asked;
    expect(first.request).toMatchObject({ toolName: "mcp__Echo__shout", kind: "connector", target: "Echo · shout" });
    expect(first.request.summary).toBe('Echo · shout {"text":"hey"}');
    const askedAgain = log.next("permission_request");
    await host.answerPermission(first.requestId, "allow");
    const second = await askedAgain;
    expect(second.request.toolName).toBe("mcp__Echo__fail");
    await host.answerPermission(second.requestId, "allow");
    await ended;

    const names = (model.requests[0]?.tools ?? []).map((t) => t.name);
    expect(names.slice(-3)).toEqual(["mcp__Echo__echo", "mcp__Echo__shout", "mcp__Echo__fail"]);
    expect(model.requests[0]?.tools.find((t) => t.name === "mcp__Echo__echo")?.inputSchema).toMatchObject({
      type: "object",
      properties: { text: { type: "string" } },
    });
    const messages = model.requests[3]?.messages ?? [];
    expect(toolResults(messages[2])[0]?.content).toBe("hello there");
    expect(toolResults(messages[4])[0]?.content).toBe("HEY");
    expect(toolResults(messages[6])[0]).toMatchObject({ is_error: true, content: "it broke" });

    await host.removeConnector(saved?.id ?? "");
    const restarted = await setup([turn([toolUse("t4", "mcp__Echo__echo", { text: "x" })], "tool_use"), turn([text("ok")])], dataDir);
    ended = restarted.log.next("run_end");
    await restarted.host.send(view.id, "again");
    await ended;
    expect((restarted.model.requests[0]?.tools ?? []).map((t) => t.name)).toEqual(names);
    const result = toolResults(restarted.model.requests[1]?.messages.at(-1))[0];
    expect(result).toMatchObject({ is_error: true });
    expect(result?.content).toContain("removed or turned off");
  }, 20_000);

  it("reports a connector that cannot start and leaves it out of the task", async () => {
    const { host, workspace } = await setup([]);
    await host.saveConnector({ ...echo, name: "Broken", command: "/no/such/program" }, null);
    const view = await host.createSession(workspace);
    expect(view.unavailableConnectors).toEqual([
      { name: "Broken", detail: "Could not start /no/such/program: there is no such program. Check the command, or give its full path." },
    ]);
    const [info] = await host.listConnectors();
    expect(info?.status).toMatchObject({ state: "error", code: "other" });
  });

  it("imports servers written for Claude Desktop", async () => {
    const { host } = await setup([]);
    const json = JSON.stringify({
      mcpServers: {
        files: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"] },
        docs: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer abc" } },
      },
    });
    const list = await host.importConnectors(json);
    expect(list.map((c) => [c.name, c.transport, c.command ?? c.url, c.headerNames])).toEqual([
      ["files", "stdio", "npx", []],
      ["docs", "http", "https://example.com/mcp", ["Authorization"]],
    ]);
    await expect(host.importConnectors(json)).rejects.toThrow("There is already a connector named files.");
    await expect(host.importConnectors('{"mcpServers": {"bad": {}}}')).rejects.toThrow("Could not read bad");
  });
});

describe("plugins", () => {
  async function makePlugin(root: string): Promise<string> {
    const dir = path.join(root, "demo-plugin");
    await mkdir(path.join(dir, ".claude-plugin"), { recursive: true });
    await mkdir(path.join(dir, "commands"), { recursive: true });
    await writeFile(
      path.join(dir, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "demo", version: "1.2.0", description: "A demo", author: { name: "Ada" } }),
    );
    await writeSkill(path.join(dir, "skills", "review"), "review", "Review a change");
    await writeFile(
      path.join(dir, ".mcp.json"),
      JSON.stringify({ mcpServers: { helper: { command: process.execPath, args: [FIXTURE], env: { GREETING: "${CLAUDE_PLUGIN_ROOT}" } } } }),
    );
    return dir;
  }

  it("installs a plugin from a folder, offers its skills and connectors, and uninstalls it", async () => {
    const dataDir = await tempDir("neobot-home-");
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: () => {} });
    try {
      const source = await makePlugin(await tempDir());
      const [plugin] = await host.installPlugin(source);
      const installed = path.join(dataDir, "plugins", "demo");
      expect(plugin).toEqual({
        name: "demo",
        version: "1.2.0",
        description: "A demo",
        author: "Ada",
        source,
        path: installed,
        enabled: true,
        skills: ["demo:review"],
        connectors: ["helper"],
        unsupported: ["commands"],
        problem: null,
      });
      expect((await host.listSkills()).map((s) => s.id)).toEqual(["plugin/demo/review", "builtin/web-design"]);

      const [connector] = await host.listConnectors();
      expect(connector).toMatchObject({ id: "plugin/demo/helper", plugin: "demo", args: [FIXTURE] });
      const tested = await host.testConnector("plugin/demo/helper");
      expect(tested.status.state).toBe("connected");
      await expect(host.removeConnector("plugin/demo/helper")).rejects.toThrow("go with the plugin");

      await expect(host.installPlugin(source)).rejects.toThrow("already installed");
      await host.setPluginEnabled("demo", false);
      expect((await host.listSkills()).map((s) => s.id)).toEqual(["builtin/web-design"]);
      expect(await host.listConnectors()).toEqual([]);

      await host.removePlugin("demo");
      expect(await host.listPlugins()).toEqual([]);
      await expect(readFile(path.join(installed, ".claude-plugin", "plugin.json"))).rejects.toThrow();
    } finally {
      host.dispose();
    }
  }, 20_000);

  it("fills ${CLAUDE_PLUGIN_ROOT} in a plugin's servers", async () => {
    const dataDir = await tempDir("neobot-home-");
    const model = new ScriptedModel([turn([toolUse("t1", "mcp__helper__echo", { text: "!" })], "tool_use"), turn([text("ok")])]);
    const log = new EventLog();
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: log.emit, createModel: () => model });
    try {
      await host.installPlugin(await makePlugin(await tempDir()));
      const view = await host.createSession(await tempDir());
      const ended = log.next("run_end");
      await host.send(view.id, "go");
      await ended;
      expect(toolResults(model.requests[1]?.messages.at(-1))[0]?.content).toBe(`${path.join(dataDir, "plugins", "demo")} !`);
    } finally {
      host.dispose();
    }
  }, 20_000);

  it("refuses a folder that is not a plugin", async () => {
    const dataDir = await tempDir("neobot-home-");
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: () => {} });
    await expect(host.installPlugin(await tempDir())).rejects.toThrow("not a plugin");
    await expect(host.installPlugin("relative/path/to/folder")).rejects.toThrow("neither a git address nor a folder");
  });
});
