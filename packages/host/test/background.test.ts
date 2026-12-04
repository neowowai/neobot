import { describe, expect, it } from "vitest";
import { AgentSession } from "../src";
import { BackgroundJobs } from "../src/background";
import { bashOutputTool, bashStopTool, bashTool } from "../src/tools/bash";
import type { ToolContext } from "../src/tools/types";
import { ScriptedModel, tempDir, text, toolContext, toolUse, turn } from "./helpers";

async function setup() {
  const root = await tempDir();
  const background = new BackgroundJobs();
  const ctx: ToolContext = { ...toolContext(root), background };
  return { root, background, ctx };
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("commands in the background", () => {
  it("starts a command and returns at once, then reads its new output and stops it and what it started", async () => {
    const { ctx, background } = await setup();
    try {
      const started = (await bashTool.run({ command: "echo ready; (sleep 60 & echo $! > child.pid; wait)", background: true }, ctx)) as string;
      expect(started).toBe(
        "Started in the background as bg1.\nready\n[still running]\nRead more of its output with bash_output, and end it with bash_stop.",
      );
      expect(await bashOutputTool.run({ id: "bg1" }, ctx)).toBe("(no new output)\n[still running]");
      expect(bashOutputTool.access({ id: "bg1" }, ctx)).toMatchObject({ kind: "exec", readOnly: true, summary: "read the output of echo ready; (sleep 60 & echo $! > child.pid; wait)" });

      const child = Number((await bashTool.run({ command: "cat child.pid" }, ctx)) as string);
      expect(alive(child)).toBe(true);
      expect(await bashStopTool.run({ id: "bg1" }, ctx)).toBe("Stopped bg1.\n(no new output)\n[ended: it was stopped]");
      // The whole group was signalled at once; the system takes a moment to be rid of each process.
      for (let i = 0; i < 50 && alive(child); i++) await new Promise((resolve) => setTimeout(resolve, 20));
      expect(alive(child)).toBe(false);
      expect(await bashStopTool.run({ id: "bg1" }, ctx)).toBe("bg1 had already ended.\n(no new output)\n[ended: it was stopped]");
      expect(background.list()).toEqual([{ id: "bg1", command: "echo ready; (sleep 60 & echo $! > child.pid; wait)", running: false, code: null }]);
    } finally {
      background.stopAll();
    }
  });

  it("reports a command that ends at once, or cannot start, in the call that started it", async () => {
    const { ctx, background } = await setup();
    expect(await bashTool.run({ command: "echo built; exit 3", background: true }, ctx)).toBe("Started in the background as bg1.\nbuilt\n[ended with exit code 3]");
    expect(await bashTool.run({ command: "no-such-program-here", background: true }, ctx)).toMatch(/^Started in the background as bg2\.\n.*not found\n\[ended with exit code 127\]$/);
    await expect(bashOutputTool.run({ id: "bg9" }, ctx)).rejects.toThrow(/There is no background command bg9\. These exist:\nbg1 \(ended\): echo built; exit 3/);
    await expect(bashStopTool.run({ id: "nope" }, { ...ctx, background: new BackgroundJobs() })).rejects.toThrow(/None has been started in this task/);
    await expect(bashTool.run({ command: "sleep 1", background: true }, { ...ctx, background: undefined })).rejects.toThrow(/not available here/);
    expect(background.list().every((job) => !job.running)).toBe(true);
  });

  it("keeps only the latest output of a job nobody reads, and allows only so many at once", async () => {
    const { root, ctx, background } = await setup();
    try {
      // It ends within the first look, so the call that started it already carries what was kept of its output.
      const output = (await bashTool.run({ command: "head -c 300000 /dev/zero | tr '\\0' 'x'; echo; echo END", background: true }, ctx)) as string;
      expect(output.startsWith("Started in the background as bg1.\n[earlier output was dropped]\nxxxx")).toBe(true);
      expect(output.endsWith("\nEND\n[ended with exit code 0]")).toBe(true);
      expect(output.length).toBeLessThan(200_100);
      expect(await bashOutputTool.run({ id: "bg1" }, ctx)).toBe("(no new output)\n[ended with exit code 0]");

      for (let i = 0; i < 8; i++) background.start("sleep 60", "/bin/sleep", ["60"], { cwd: root, env: process.env });
      await expect(bashTool.run({ command: "sleep 60", background: true }, ctx)).rejects.toThrow(/8 background commands are already running/);
    } finally {
      background.stopAll();
    }
  });

  it("belongs to its session: later calls reach it, and it ends when the session is disposed of", async () => {
    const model = new ScriptedModel([
      turn([toolUse("t1", "bash", { command: "echo $$ > server.pid; sleep 60", background: true })], "tool_use"),
      turn([toolUse("t2", "bash_output", { id: "bg1" }), toolUse("t3", "bash", { command: "cat server.pid" })], "tool_use"),
      turn([text("It is running.")]),
    ]);
    const session = await AgentSession.create({ model, workspace: await tempDir(), dataDir: await tempDir("neobot-home-"), permissionMode: "bypass", sandbox: null });
    try {
      await session.send("start the server");
      const results = JSON.stringify(model.requests[2]?.messages.at(-1));
      expect(results).toContain("[still running]");
      const pid = Number(/"content":"(\d+)"/.exec(results)?.[1]);
      expect(alive(pid)).toBe(true);
      session.dispose();
      for (let i = 0; i < 50 && alive(pid); i++) await new Promise((resolve) => setTimeout(resolve, 20));
      expect(alive(pid)).toBe(false);
    } finally {
      session.dispose();
    }
  });
});
