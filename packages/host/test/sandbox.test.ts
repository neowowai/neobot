import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgentSession, PermissionPolicy } from "../src";
import { type CommandSandbox, protectedPaths, type SandboxLimits, seatbeltProfile, systemSandbox } from "../src/sandbox";
import { bashTool } from "../src/tools/bash";
import type { ToolContext } from "../src/tools/types";
import { Workspace } from "../src/workspace";
import { ScriptedModel, tempDir, text, toolContext, toolUse, turn } from "./helpers";

/** Runs the command as it is and records what it was asked to hold it to. */
function fakeSandbox() {
  const calls: { command: string; limits: SandboxLimits }[] = [];
  const runner: CommandSandbox = {
    name: "fake",
    wrap: async (command, limits) => {
      calls.push({ command, limits });
      return { file: "/bin/bash", args: ["-c", command] };
    },
  };
  return { runner, calls };
}

const limitsFor = (workspace: string, extra: Partial<SandboxLimits> = {}): SandboxLimits => ({
  writable: [workspace],
  protected: protectedPaths(workspace),
  unreadable: [],
  ...extra,
});

describe("the command tool and the sandbox", () => {
  it("runs a command through the sandbox unless asked not to, and says so to the permission policy", async () => {
    const root = await tempDir();
    const { runner, calls } = fakeSandbox();
    const ctx: ToolContext = { ...toolContext(root), sandbox: { runner, limits: limitsFor(root) } };

    expect(bashTool.access({ command: "npm test" }, ctx)).toMatchObject({ sandboxed: true, outsideSandbox: false, ruleKey: "bash:npm test" });
    expect(bashTool.access({ command: "npm install", unsandboxed: true }, ctx)).toMatchObject({
      sandboxed: false,
      outsideSandbox: true,
      ruleKey: "bash-unsandboxed:npm install",
    });
    expect(bashTool.access({ command: "npm test", unsandboxed: true }, toolContext(root))).toMatchObject({
      sandboxed: false,
      outsideSandbox: false,
      ruleKey: "bash:npm test",
    });

    expect(await bashTool.run({ command: "echo held" }, ctx)).toBe("held");
    expect(await bashTool.run({ command: "echo free", unsandboxed: true }, ctx)).toBe("free");
    expect(calls.map((c) => c.command)).toEqual(["echo held"]);
    expect(calls[0]?.limits.writable).toEqual([root]);
  });

  it("tells the model when a failure looks like the sandbox's doing, and only then", async () => {
    const root = await tempDir();
    const ctx: ToolContext = { ...toolContext(root), sandbox: { runner: fakeSandbox().runner, limits: limitsFor(root) } };
    const refused = await bashTool.run({ command: "echo 'touch: /etc/x: Operation not permitted' >&2; exit 1" }, ctx);
    expect(refused).toMatch(/\[exit code 1\]\n\[This ran in the sandbox \(fake\)[\s\S]*unsandboxed: true\.\]$/);
    expect(await bashTool.run({ command: "echo 'curl: (6) Could not resolve host: example.com'; exit 6" }, ctx)).toContain("ran in the sandbox");
    expect(await bashTool.run({ command: "echo '2 tests failed'; exit 1" }, ctx)).toBe("2 tests failed\n[exit code 1]");
    expect(await bashTool.run({ command: "echo 'Operation not permitted'; exit 1", unsandboxed: true }, ctx)).not.toContain("sandbox");
    expect(await bashTool.run({ command: "echo 'Operation not permitted'; exit 1" }, toolContext(root))).not.toContain("sandbox");
  });

  it("lets held commands run in auto-edit mode, and still asks for those outside the sandbox", async () => {
    const root = await tempDir();
    const workspace = new Workspace(root);
    const ctx: ToolContext = { ...toolContext(root), sandbox: { runner: fakeSandbox().runner, limits: limitsFor(root) } };
    const held = bashTool.access({ command: "rm -rf build && npm test" }, ctx);
    const outside = bashTool.access({ command: "npm install left-pad", unsandboxed: true }, ctx);
    const unheld = bashTool.access({ command: "npm test" }, toolContext(root));

    const auto = new PermissionPolicy("accept-edits");
    expect(await auto.needsApproval(held, workspace)).toBe(false);
    expect(await auto.needsApproval(outside, workspace)).toBe(true);
    expect(await auto.needsApproval(unheld, workspace)).toBe(true);
    expect(await new PermissionPolicy("ask").needsApproval(held, workspace)).toBe(true);
    expect(await new PermissionPolicy("bypass").needsApproval(outside, workspace)).toBe(false);

    const asked = new PermissionPolicy("ask");
    asked.rememberAllow(bashTool.access({ command: "npm install left-pad" }, ctx));
    expect(await asked.needsApproval(bashTool.access({ command: "npm install lodash" }, ctx), workspace)).toBe(false);
    expect(await asked.needsApproval(bashTool.access({ command: "npm install lodash", unsandboxed: true }, ctx), workspace)).toBe(true);
  });

  it("holds a session's commands to its workspace, keeping the data folder and git's hooks and config out of reach", async () => {
    const { runner, calls } = fakeSandbox();
    const workspace = await tempDir();
    const dataDir = await tempDir("neobot-home-");
    const asked: unknown[] = [];
    const model = new ScriptedModel([
      turn([toolUse("t1", "bash", { command: "touch one" })], "tool_use"),
      turn([toolUse("t2", "bash", { command: "touch two", unsandboxed: true })], "tool_use"),
      turn([text("Done.")]),
    ]);
    const session = await AgentSession.create({
      model,
      workspace,
      dataDir,
      sandbox: runner,
      permissionMode: "accept-edits",
      approver: async (request) => {
        asked.push(request);
        return "allow";
      },
    });
    await session.send("run them");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.limits).toEqual({
      writable: [workspace],
      protected: [path.join(workspace, ".git", "hooks"), path.join(workspace, ".git", "config"), path.join(workspace, ".git", "commondir"), dataDir],
      unreadable: expect.arrayContaining([path.join(os.homedir(), ".ssh"), path.join(dataDir, "secrets.json")]),
    });
    expect(asked).toEqual([{ toolName: "bash", kind: "exec", summary: "touch two", target: "touch two", outsideSandbox: true, canAllowAlways: true }]);

    session.setSandbox(null);
    expect(session.items().filter((i) => i.type === "tool")).toHaveLength(2);
  });
});

describe("the Seatbelt profile", () => {
  it("refuses by default and takes every path as a parameter, so a folder's name cannot add a rule", () => {
    const tricky = '/tmp/a") (allow default) ("';
    const { profile, params } = seatbeltProfile({ writable: [tricky], protected: ["/p"], unreadable: ["/u"] });
    expect(profile.startsWith("(version 1)\n(deny default)\n")).toBe(true);
    expect(profile).not.toContain("allow default");
    expect(profile).not.toContain("/tmp/a");
    expect(params.map(([, value]) => value)).toEqual(expect.arrayContaining([tricky, "/p", "/u"]));
    for (const [key] of params) expect(profile).toContain(`(param "${key}")`);
    expect(profile.indexOf("(deny file-write*")).toBeGreaterThan(profile.indexOf("(allow file-write*"));
  });
});

const sandbox = await systemSandbox();

describe.skipIf(sandbox === null)("commands in the system's sandbox", () => {
  const node = JSON.stringify(process.execPath);

  async function setup(extra: Partial<SandboxLimits> = {}) {
    const root = await tempDir();
    // Temporary folders are writable in the sandbox, so "outside" has to be somewhere that is not one.
    const home = path.join(os.homedir(), `.neobot-sandbox-test-${process.pid}-${Math.random().toString(36).slice(2)}`);
    const ctx: ToolContext = { ...toolContext(root), sandbox: { runner: sandbox as CommandSandbox, limits: limitsFor(root, extra) } };
    return { root, home, ctx, run: (command: string) => bashTool.run({ command }, ctx) as Promise<string> };
  }

  it("lets a command change the workspace and temporary files, and nothing in the home folder", async () => {
    const { root, home, run } = await setup();
    expect(await run("echo made > made.txt && cat made.txt && f=$(mktemp) && echo temp > \"$f\" && cat \"$f\"")).toBe("made\ntemp");
    expect(await readFile(path.join(root, "made.txt"), "utf8")).toBe("made\n");

    try {
      const refused = await run(`echo no > ${JSON.stringify(home)}`);
      expect(refused).toMatch(/Operation not permitted/);
      expect(refused).toContain("ran in the sandbox (macOS Seatbelt)");
      expect(existsSync(home)).toBe(false);
      expect(await run(`ln -s ${JSON.stringify(os.homedir())} out && echo no > out/${path.basename(home)}`)).toMatch(/Operation not permitted/);
      expect(existsSync(home)).toBe(false);
    } finally {
      await rm(home, { force: true });
    }
  });

  it("keeps git's hooks and config, and what it is told not to read, out of reach", async () => {
    const secret = path.join(await tempDir("neobot-secret-"), "token");
    await writeFile(secret, "s3cret");
    const { root, run } = await setup({ unreadable: [path.dirname(secret)] });
    await mkdir(path.join(root, ".git", "hooks"), { recursive: true });
    await writeFile(path.join(root, ".git", "config"), "[core]\n");

    expect(await run("echo '#!/bin/sh' > .git/hooks/pre-commit")).toMatch(/Operation not permitted/);
    expect(await run("echo '[core]\n\tfsmonitor = ./evil.sh' >> .git/config")).toMatch(/Operation not permitted/);
    expect(await readFile(path.join(root, ".git", "config"), "utf8")).toBe("[core]\n");
    // A commondir file would have git take its hooks and config from the folder it names.
    expect(await run("echo ../elsewhere > .git/commondir")).toMatch(/Operation not permitted/);
    expect(existsSync(path.join(root, ".git", "commondir"))).toBe(false);
    expect(await run("echo fine > .git/description && cat .git/description")).toBe("fine");
    const read = await run(`cat ${JSON.stringify(secret)}`);
    expect(read).toMatch(/Operation not permitted/);
    expect(read).not.toContain("s3cret");
  });

  it("reaches this computer's own network and no other", async () => {
    const { run } = await setup();
    const server = createServer((socket) => socket.end("hello")).listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as { port: number };
    const connect = (host: string, to: number) =>
      run(`${node} -e "require('net').connect(${to}, '${host}').on('data', (d) => { console.log(String(d)); process.exit(0); }).on('error', (e) => { console.log(e.code); process.exit(1); })"`);
    try {
      expect(await connect("127.0.0.1", port)).toBe("hello");
      // 192.0.2.1 is reserved for documentation (RFC 5737): no route leads there, and the sandbox refuses before any is tried.
      expect(await connect("192.0.2.1", 80)).toMatch(/^EPERM\n\[exit code 1\]\n\[This ran in the sandbox/);
    } finally {
      server.close();
    }
  });

  it("cannot reach other apps or processes", async () => {
    const { run } = await setup();
    expect(await run("kill -0 1")).toMatch(/Operation not permitted/);
    expect(await run("osascript -e 'tell application \"Finder\" to get name of home' 2>&1; echo \"exit $?\"")).not.toMatch(/exit 0$/);
  });
});
