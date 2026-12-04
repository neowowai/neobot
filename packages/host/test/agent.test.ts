import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AgentEvent, PermissionRequest } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AgentSession, defaultTools, defineTool, type Message } from "../src";
import { ScriptedModel, tempDir, text, toolUse, turn } from "./helpers";

async function setup(model: ScriptedModel, extra: Partial<Parameters<typeof AgentSession.create>[0]> = {}) {
  const workspace = await tempDir();
  const dataDir = await tempDir("neobot-home-");
  const events: AgentEvent[] = [];
  const session = await AgentSession.create({
    model,
    workspace,
    dataDir,
    onEvent: (e) => events.push(e),
    ...extra,
  });
  return { session, workspace, dataDir, events };
}

function toolResults(message: Message | undefined) {
  const content = message?.content;
  if (!Array.isArray(content)) throw new Error("expected a content array");
  return content.filter((b) => b.type === "tool_result");
}

describe("AgentSession", () => {
  it("runs a tool call, feeds the result back, and ends with the model's text", async () => {
    const model = new ScriptedModel([
      turn([text("Creating the file."), toolUse("t1", "write_file", { path: "hello.txt", content: "hi\n" })], "tool_use"),
      turn([text("Done.")]),
    ]);
    const { session, workspace, events } = await setup(model, { permissionMode: "accept-edits" });

    const result = await session.send("make hello.txt");

    expect(result).toMatchObject({ stopReason: "end_turn", finalText: "Done.", turns: 2 });
    expect(await readFile(path.join(workspace, "hello.txt"), "utf8")).toBe("hi\n");
    expect(session.history.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
    expect(toolResults(model.requests[1]?.messages.at(-1))).toEqual([
      { type: "tool_result", tool_use_id: "t1", content: "Created hello.txt (1 lines)." },
    ]);
    expect(events.filter((e) => e.type === "tool_start")).toEqual([
      { type: "tool_start", id: "t1", name: "write_file", summary: "write hello.txt", target: "hello.txt" },
    ]);
  });

  it("puts the environment and project instructions only in the first message", async () => {
    const model = new ScriptedModel([turn([text("a")]), turn([text("b")])]);
    const { session, workspace } = await setup(model);
    await writeFile(path.join(workspace, "AGENTS.md"), "Always use tabs.");

    await session.send("first");
    await session.send("second");

    const first = model.requests[0]?.messages[0];
    const firstText = JSON.stringify(first);
    expect(firstText).toContain("<environment>");
    expect(firstText).toContain("Always use tabs.");
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).not.toContain("<environment>");
    expect(model.requests[0]?.system).toBe(model.requests[1]?.system);
  });

  it("sends a host's own system prompts and environment in place of NeoBot's", async () => {
    const model = new ScriptedModel([
      turn([toolUse("t1", "agent", { description: "look", prompt: "look around" })], "tool_use"),
      turn([text("report")]),
      turn([text("done")]),
      turn([text("again")]),
    ]);
    const seen: { skills: number; memory: string }[] = [];
    const { session } = await setup(model, {
      permissionMode: "bypass",
      systemPrompt: "You edit a canvas.",
      subAgentPrompt: "You help the canvas agent.",
      environment: async ({ skills, memory }) => {
        seen.push({ skills: skills.length, memory });
        return "<canvas>c1</canvas>";
      },
    });

    await session.send("first");
    await session.send("second");

    expect(model.requests.map((r) => r.system)).toEqual([
      "You edit a canvas.",
      "You help the canvas agent.",
      "You edit a canvas.",
      "You edit a canvas.",
    ]);
    expect(JSON.stringify(model.requests[0]?.messages[0])).toContain("<canvas>c1</canvas>");
    expect(JSON.stringify(model.requests[0]?.messages[0])).not.toContain("<environment>");
    expect(JSON.stringify(model.requests[1]?.messages[0])).toContain("<canvas>c1</canvas>");
    expect(JSON.stringify(model.requests[3]?.messages.at(-1))).not.toContain("<canvas>");
    expect(seen).toHaveLength(2);
  });

  it("refuses calls that need approval when no approver is attached", async () => {
    const model = new ScriptedModel([
      turn([toolUse("t1", "bash", { command: "touch made-it" })], "tool_use"),
      turn([text("Could not run it.")]),
    ]);
    const { session, workspace } = await setup(model, { permissionMode: "ask" });

    await session.send("run it");

    const [result] = toolResults(model.requests[1]?.messages.at(-1));
    expect(result).toMatchObject({ is_error: true });
    expect(JSON.stringify(result)).toContain('Not allowed without approval in permission mode \\"ask\\"');
    await expect(readFile(path.join(workspace, "made-it"))).rejects.toThrow();
  });

  it("asks the approver once for a command prefix allowed always", async () => {
    const asked: PermissionRequest[] = [];
    const model = new ScriptedModel([
      turn([toolUse("t1", "bash", { command: "printf one" }), toolUse("t2", "bash", { command: "printf two" })], "tool_use"),
      turn([text("ok")]),
    ]);
    const { session } = await setup(model, {
      permissionMode: "ask",
      approver: async (request) => {
        asked.push(request);
        return "allow-always";
      },
    });

    await session.send("echo twice");

    expect(asked).toEqual([{ toolName: "bash", kind: "exec", summary: "printf one", target: "printf one", canAllowAlways: true }]);
    const results = toolResults(model.requests[1]?.messages.at(-1));
    expect(results.map((r) => ("content" in r ? r.content : null))).toEqual(["one", "two"]);
  });

  it("offers no allow-always for a compound command, and takes one as a plain allow", async () => {
    const asked: PermissionRequest[] = [];
    const model = new ScriptedModel([
      turn([toolUse("t1", "bash", { command: "printf one && printf two" })], "tool_use"),
      turn([toolUse("t2", "bash", { command: "printf one && printf two" })], "tool_use"),
      turn([text("ok")]),
    ]);
    const { session } = await setup(model, {
      permissionMode: "ask",
      approver: async (request) => {
        asked.push(request);
        return "allow-always";
      },
    });

    await session.send("chain them");

    // Its first words say nothing of the rest, so nothing is remembered and the second run is asked about too.
    expect(asked.map((r) => [r.summary, r.canAllowAlways])).toEqual([
      ["printf one && printf two", false],
      ["printf one && printf two", false],
    ]);
  });

  it("offers allow-always for a file change only while edits are asked about", async () => {
    const asked: PermissionRequest[] = [];
    const model = new ScriptedModel([
      turn([toolUse("t1", "write_file", { path: "a.txt", content: "a" })], "tool_use"),
      turn([toolUse("t2", "write_file", { path: "b.txt", content: "b" })], "tool_use"),
      turn([text("ok")]),
    ]);
    const { session } = await setup(model, {
      permissionMode: "ask",
      approver: async (request) => {
        asked.push(request);
        return "allow-always";
      },
    });

    await session.send("write two");

    // "Allow all edits" switched on accept-edits, so the second file was not asked about.
    expect(asked.map((r) => [r.kind, r.canAllowAlways])).toEqual([["edit", true]]);
  });

  it("offers no allow-always for reading outside the project", async () => {
    const outside = await tempDir("neobot-outside-");
    await writeFile(path.join(outside, "note.txt"), "far away");
    const asked: PermissionRequest[] = [];
    const model = new ScriptedModel([
      turn([toolUse("t1", "read_file", { path: path.join(outside, "note.txt") })], "tool_use"),
      turn([text("ok")]),
    ]);
    const { session } = await setup(model, {
      permissionMode: "ask",
      approver: async (request) => {
        asked.push(request);
        return "allow";
      },
    });

    await session.send("read it");

    expect(asked.map((r) => [r.kind, r.canAllowAlways])).toEqual([["read", false]]);
  });

  it("returns invalid tool input to the model as an error instead of running it", async () => {
    const model = new ScriptedModel([
      turn([toolUse("t1", "write_file", { path: "x.txt" })], "tool_use"),
      turn([text("retrying")]),
    ]);
    const { session, workspace } = await setup(model, { permissionMode: "bypass" });

    await session.send("write");

    const [result] = toolResults(model.requests[1]?.messages.at(-1));
    expect(result).toMatchObject({ is_error: true });
    expect(JSON.stringify(result)).toContain("Invalid input for write_file");
    await expect(readFile(path.join(workspace, "x.txt"))).rejects.toThrow();
  });

  it("does not run a tool call cut off at max_tokens and lets the model retry", async () => {
    const model = new ScriptedModel([
      turn([toolUse("t1", "write_file", { path: "big.txt", content: "partial" })], "max_tokens"),
      turn([text("smaller steps now")]),
    ]);
    const { session, workspace } = await setup(model, { permissionMode: "bypass" });

    const result = await session.send("write a big file");

    expect(result.stopReason).toBe("end_turn");
    await expect(readFile(path.join(workspace, "big.txt"))).rejects.toThrow();
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain("cut off at the output length limit");
  });

  it("closes tool calls left in a refused turn so the history stays valid", async () => {
    const model = new ScriptedModel([turn([toolUse("t1", "bash", { command: "ls" })], "refusal")]);
    const { session, events } = await setup(model, { permissionMode: "bypass" });

    const result = await session.send("something");

    expect(result.stopReason).toBe("refusal");
    expect(session.history.at(-1)?.role).toBe("user");
    expect(toolResults(session.history.at(-1))).toHaveLength(1);
    expect(events.some((e) => e.type === "notice")).toBe(true);
  });

  it("saves long tool output to the session folder and sends its head and tail", async () => {
    const huge = defineTool({
      name: "huge",
      description: "returns a lot",
      schema: z.object({}),
      access: () => ({ kind: "read", paths: [], summary: "huge", target: "" }),
      run: async () => `START${"x".repeat(50_000)}END`,
    });
    const model = new ScriptedModel([turn([toolUse("t1", "huge", {})], "tool_use"), turn([text("ok")])]);
    const { session } = await setup(model, { tools: [...defaultTools(), huge] });

    await session.send("go");

    const [result] = toolResults(model.requests[1]?.messages.at(-1));
    const content = result && "content" in result ? String(result.content) : "";
    expect(content.length).toBeLessThan(26_000);
    expect(content.startsWith("START")).toBe(true);
    expect(content.endsWith("END")).toBe(true);
    const saved = content.match(/Full output: (\S+\.txt)/)?.[1];
    expect(saved && (await readFile(saved, "utf8")).length).toBe(50_008);
  });

  it("resumes a saved session with its history", async () => {
    const model = new ScriptedModel([turn([text("first answer")]), turn([text("second answer")])]);
    const { session, workspace, dataDir } = await setup(model);
    await session.send("hello");

    const resumed = await AgentSession.create({ model, workspace, dataDir, resumeSessionId: session.id });
    expect(resumed.history).toHaveLength(2);
    await resumed.send("again");
    expect(model.requests[1]?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("closes tool calls a crashed session left without results when it resumes", async () => {
    const model = new ScriptedModel([turn([text("ok")])]);
    const { session, dataDir } = await setup(model);
    await session.send("hello");
    await appendFile(
      path.join(session.sessionDir, "transcript.jsonl"),
      `${JSON.stringify({ role: "user", content: "run it" })}\n` +
        `${JSON.stringify({ role: "assistant", content: [toolUse("t9", "bash", { command: "make" })] })}\n`,
    );

    const resumed = await AgentSession.create({ model, dataDir, resumeSessionId: session.id });
    expect(resumed.summary).toMatchObject({ id: session.id, title: "hello", workspace: session.summary.workspace });
    expect(toolResults(resumed.history.at(-1))).toEqual([
      expect.objectContaining({ tool_use_id: "t9", is_error: true }),
    ]);
    expect(resumed.items().at(-1)).toMatchObject({ type: "tool", id: "t9", summary: "make", status: "error" });
  });

  it("undoes the files changed by the last message", async () => {
    const model = new ScriptedModel([
      turn([toolUse("t1", "write_file", { path: "a.txt", content: "new" })], "tool_use"),
      turn([text("done")]),
    ]);
    const { session, workspace } = await setup(model, { permissionMode: "accept-edits" });
    await session.send("create a.txt");
    expect(await readFile(path.join(workspace, "a.txt"), "utf8")).toBe("new");

    const undone = await session.undo();
    expect(undone?.files).toEqual([path.join(workspace, "a.txt")]);
    await expect(readFile(path.join(workspace, "a.txt"))).rejects.toThrow();
  });

  it("sends the same tool list in a fixed order with JSON schemas", async () => {
    const model = new ScriptedModel([turn([text("a")])]);
    const { session } = await setup(model);
    await session.send("hi");
    const tools = model.requests[0]?.tools ?? [];
    expect(tools.map((t) => t.name)).toEqual([
      "agent", "bash", "bash_output", "bash_stop", "edit_file", "glob", "grep", "present_plan", "read_file", "remember", "skill", "todo_write",
      "web_fetch", "web_search", "write_file",
    ]);
    const edit = tools.find((t) => t.name === "edit_file");
    expect(edit?.inputSchema).toMatchObject({ type: "object", required: ["path", "old_string", "new_string"] });
    expect(edit?.inputSchema).not.toHaveProperty("$schema");
  });
});
