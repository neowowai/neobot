import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentEvent, PermissionRequest } from "@neobot/protocol";
import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  AgentSession,
  type BrowserControl,
  browserPlace,
  browserTools,
  type ComputerAction,
  type ComputerControl,
  computerTools,
  HostService,
  type HostServiceOptions,
  MemorySecretStore,
  type ModelClient,
  type ModelTurnRequest,
  OpenAIChatModel,
  OpenAIResponsesModel,
  PermissionPolicy,
  resolveBrowserAddress,
  type Tool,
  ToolError,
  Workspace,
} from "../src";
import { EventLog, ScriptedModel, tempDir, text, toolContext, toolUse, turn } from "./helpers";

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** A browser that is only an address and a log of what was asked of it. */
class FakeBrowser implements BrowserControl {
  url: string | null = null;
  readonly calls: string[] = [];
  /** Where the next click leaves the browser. */
  clickLeadsTo: string | null = null;

  currentURL = () => this.url;
  private page(): string {
    return `Page: ${this.url}\n- button "Go" [ref=e1]`;
  }
  async navigate(url: string) {
    this.calls.push(`navigate ${url}`);
    this.url = url;
    return this.page();
  }
  async snapshot() {
    this.calls.push("snapshot");
    return this.page();
  }
  async click(target: unknown) {
    this.calls.push(`click ${JSON.stringify(target)}`);
    if (this.clickLeadsTo) this.url = this.clickLeadsTo;
    return this.page();
  }
  async type(target: unknown, value: string, options: unknown) {
    this.calls.push(`type ${JSON.stringify(target)} ${value} ${JSON.stringify(options)}`);
    return this.page();
  }
  async pressKey(key: string) {
    this.calls.push(`key ${key}`);
    return this.page();
  }
  async scroll(direction: string, pixels: number) {
    this.calls.push(`scroll ${direction} ${pixels}`);
    return this.page();
  }
  async screenshot() {
    this.calls.push("screenshot");
    return { text: "Screenshot 1×1.", images: [{ mediaType: "image/png" as const, data: PIXEL }] };
  }
}

class FakeComputer implements ComputerControl {
  readonly calls: { sessionId: string; action: ComputerAction }[] = [];
  async apps() {
    return "Notes (frontmost)\nSafari";
  }
  async act(sessionId: string, action: ComputerAction) {
    this.calls.push({ sessionId, action });
    return { text: `${action.action} in ${action.app}`, images: [{ mediaType: "image/png" as const, data: PIXEL }] };
  }
}

function tool(tools: Tool[], name: string): Tool {
  const found = tools.find((t) => t.name === name);
  if (!found) throw new Error(`no tool ${name}`);
  return found;
}

describe("browser addresses", () => {
  it("sorts addresses into local pages, files, sites and the rest", () => {
    expect(browserPlace(null)).toEqual({ kind: "local" });
    expect(browserPlace("about:blank")).toEqual({ kind: "local" });
    expect(browserPlace("http://localhost:5173/app")).toEqual({ kind: "local" });
    expect(browserPlace("http://127.0.0.1:8080/")).toEqual({ kind: "local" });
    expect(browserPlace("http://[::1]:3000/")).toEqual({ kind: "local" });
    expect(browserPlace("https://Docs.Example.com/a?b")).toEqual({ kind: "site", host: "docs.example.com" });
    expect(browserPlace("http://localhost.evil.example/")).toEqual({ kind: "site", host: "localhost.evil.example" });
    expect(browserPlace("file:///tmp/a%20b.html")).toEqual({ kind: "file", path: "/tmp/a b.html" });
    expect(browserPlace("data:text/html,hi")).toEqual({ kind: "other", url: "data:text/html,hi" });
  });

  it("turns what the model writes into an address, and refuses other schemes", async () => {
    const ws = new Workspace(await tempDir());
    expect(resolveBrowserAddress("https://example.com/a", ws)).toBe("https://example.com/a");
    expect(resolveBrowserAddress("localhost:3000/x", ws)).toBe("http://localhost:3000/x");
    expect(resolveBrowserAddress("example.com", ws)).toBe("https://example.com");
    expect(resolveBrowserAddress("dist/index.html", ws)).toBe(pathToFileURL(path.join(ws.root, "dist/index.html")).href);
    expect(resolveBrowserAddress("/tmp/page.html", ws)).toBe("file:///tmp/page.html");
    expect(() => resolveBrowserAddress("javascript:alert(1)", ws)).toThrow(ToolError);
    expect(() => resolveBrowserAddress("chrome://settings", ws)).toThrow(ToolError);
    expect(() => resolveBrowserAddress("just words", ws)).toThrow(ToolError);
  });
});

describe("browser tools", () => {
  it("asks once per site, never for local pages, and for files only outside the workspace", async () => {
    const root = await tempDir();
    const ctx = toolContext(root);
    const browser = new FakeBrowser();
    const tools = browserTools(browser);
    const policy = new PermissionPolicy("accept-edits");
    const needs = (name: string, input: unknown) => policy.needsApproval(tool(tools, name).access(input, ctx), ctx.workspace);

    expect(await needs("browser_navigate", { url: "localhost:3000" })).toBe(false);
    expect(await needs("browser_navigate", { url: "index.html" })).toBe(false);
    expect(await needs("browser_navigate", { url: "file:///etc/hosts" })).toBe(true);
    expect(await needs("browser_navigate", { url: "javascript:alert(1)" })).toBe(true);

    const open = tool(tools, "browser_navigate").access({ url: "https://example.com/pricing" }, ctx);
    expect(open).toMatchObject({ kind: "browser", target: "example.com", ruleKey: "browser:example.com" });
    expect(await policy.needsApproval(open, ctx.workspace)).toBe(true);

    browser.url = "https://example.com/pricing";
    expect(await needs("browser_snapshot", {})).toBe(true);
    expect(await needs("browser_click", { ref: "e1" })).toBe(true);
    policy.rememberAllow(open);
    expect(await needs("browser_snapshot", {})).toBe(false);
    expect(await needs("browser_click", { ref: "e1" })).toBe(false);
    expect(await needs("browser_type", { ref: "e1", text: "hi" })).toBe(false);

    browser.url = "https://other.example/";
    expect(await needs("browser_snapshot", {})).toBe(true);
    expect(await needs("browser_screenshot", {})).toBe(true);
    expect(await new PermissionPolicy("bypass").needsApproval(tool(tools, "browser_snapshot").access({}, ctx), ctx.workspace)).toBe(false);
  });

  it("holds back a page the browser ended up on when it is not the one the call was approved for", async () => {
    const ctx = toolContext(await tempDir());
    const browser = new FakeBrowser();
    const tools = browserTools(browser);

    expect(await tool(tools, "browser_navigate").run({ url: "https://example.com/" }, ctx)).toContain('button "Go" [ref=e1]');

    browser.clickLeadsTo = "https://other.example/landing";
    const moved = await tool(tools, "browser_click").run({ ref: "e1" }, ctx);
    expect(moved).toContain("https://other.example/landing");
    expect(moved).not.toContain("[ref=e1]");

    browser.clickLeadsTo = "https://other.example/next";
    expect(await tool(tools, "browser_click").run({ ref: "e1" }, ctx)).toContain("[ref=e1]");

    browser.clickLeadsTo = "http://localhost:3000/";
    expect(await tool(tools, "browser_click").run({ x: 10, y: 20 }, ctx)).toContain("[ref=e1]");
    expect(browser.calls.at(-1)).toBe('click {"x":10,"y":20}');
  });

  it("passes defaults on and rejects a click with nothing to click", async () => {
    const ctx = toolContext(await tempDir());
    const browser = new FakeBrowser();
    const tools = browserTools(browser);
    await tool(tools, "browser_type").run({ ref: "e3", text: "hello" }, ctx);
    await tool(tools, "browser_scroll").run({ direction: "down" }, ctx);
    expect(browser.calls).toEqual(['type {"ref":"e3"} hello {"clear":true,"submit":false}', "scroll down 600"]);
    expect(() => tool(tools, "browser_click").run({}, ctx)).toThrow(ToolError);
    expect(tool(tools, "browser_click").schema.safeParse({ ref: "button" }).success).toBe(false);
    expect(tools.map((t) => t.name)).toEqual([...tools.map((t) => t.name)].sort());
  });
});

describe("computer tools", () => {
  it("checks each action has what it needs", () => {
    const { schema } = tool(computerTools(new FakeComputer()), "computer");
    const ok = (input: unknown) => schema.safeParse(input).success;
    expect(ok({ app: "Notes", action: "screenshot" })).toBe(true);
    expect(ok({ app: "Notes", action: "left_click", coordinate: [10, 20] })).toBe(true);
    expect(ok({ app: "Notes", action: "left_click" })).toBe(false);
    expect(ok({ app: "Notes", action: "left_click", coordinate: [10] })).toBe(false);
    expect(ok({ app: "Notes", action: "left_click_drag", coordinate: [10, 20] })).toBe(false);
    expect(ok({ app: "Notes", action: "scroll", coordinate: [10, 20] })).toBe(false);
    expect(ok({ app: "Notes", action: "scroll", coordinate: [10, 20], scroll_direction: "down" })).toBe(true);
    expect(ok({ app: "Notes", action: "type" })).toBe(false);
    expect(ok({ app: "Notes", action: "key", text: "cmd+s" })).toBe(true);
    expect(ok({ action: "screenshot" })).toBe(false);
  });

  it("asks per app in every mode but bypass, and remembers an app whatever its case", async () => {
    const ctx = toolContext(await tempDir());
    const tools = computerTools(new FakeComputer());
    const computer = tool(tools, "computer");
    const policy = new PermissionPolicy("accept-edits");
    const click = computer.access({ app: "Notes", action: "left_click", coordinate: [10.4, 20] }, ctx);
    expect(click).toMatchObject({ kind: "computer", target: "Notes", summary: "left click at (10, 20) in Notes", ruleKey: "computer:notes" });
    expect(await policy.needsApproval(click, ctx.workspace)).toBe(true);
    expect(await policy.needsApproval(computer.access({ app: "Notes", action: "screenshot" }, ctx), ctx.workspace)).toBe(true);

    policy.rememberAllow(click);
    expect(await policy.needsApproval(computer.access({ app: "notes", action: "type", text: "hi" }, ctx), ctx.workspace)).toBe(false);
    expect(await policy.needsApproval(computer.access({ app: "Safari", action: "screenshot" }, ctx), ctx.workspace)).toBe(true);
    expect(await policy.needsApproval(tool(tools, "computer_apps").access({}, ctx), ctx.workspace)).toBe(false);
    expect(await new PermissionPolicy("bypass").needsApproval(click, ctx.workspace)).toBe(false);
  });
});

describe("pictures in tool results", () => {
  async function screenshotSession(model: ModelClient) {
    const events: AgentEvent[] = [];
    const session = await AgentSession.create({
      model,
      workspace: await tempDir(),
      dataDir: await tempDir("neobot-home-"),
      tools: browserTools(new FakeBrowser()),
      onEvent: (e) => events.push(e),
    });
    return { session, events, result: await session.send("How does it look?") };
  }

  it("keeps the picture in the history as an image block after the text, and reloads it", async () => {
    const model = new ScriptedModel([turn([toolUse("s1", "browser_screenshot", {})], "tool_use"), turn([text("Looks fine.")])]);
    const dataDir = await tempDir("neobot-home-");
    const session = await AgentSession.create({ model, workspace: await tempDir(), dataDir, tools: browserTools(new FakeBrowser()) });
    await session.send("How does it look?");

    const expected = [
      {
        type: "tool_result",
        tool_use_id: "s1",
        content: [
          { type: "text", text: "Screenshot 1×1." },
          { type: "image", source: { type: "base64", media_type: "image/png", data: PIXEL } },
        ],
      },
    ];
    expect(model.requests[1]?.messages.at(-1)?.content).toEqual(expected);
    expect(session.items()).toContainEqual(expect.objectContaining({ type: "tool", name: "browser_screenshot", status: "done", preview: "Screenshot 1×1." }));

    const resumed = await AgentSession.create({
      model: new ScriptedModel([]),
      dataDir,
      resumeSessionId: session.id,
      tools: browserTools(new FakeBrowser()),
    });
    expect(resumed.history[2]?.content).toEqual(expected);
  });

  const chatChunk = (delta: unknown, finish: string | null = null) => ({
    id: "c1",
    object: "chat.completion.chunk",
    created: 1,
    model: "m",
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  const sse = (chunks: unknown[]) => `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
  const callScreenshot = sse([
    chatChunk({ tool_calls: [{ index: 0, id: "call_s", type: "function", function: { name: "browser_screenshot", arguments: "{}" } }] }),
    chatChunk({}, "tool_calls"),
  ]);
  const say = (words: string) => sse([chatChunk({ content: words }), chatChunk({}, "stop")]);

  function client(replies: (string | Response)[], sent: Record<string, unknown>[]): OpenAI {
    return new OpenAI({
      apiKey: "placeholder",
      baseURL: "http://fake.invalid/v1",
      maxRetries: 0,
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        const reply = replies.shift();
        if (reply === undefined) throw new Error("no canned reply left");
        return typeof reply === "string" ? new Response(reply, { headers: { "content-type": "text/event-stream" } }) : reply;
      },
    });
  }

  it("sends it to a Chat Completions service in a user message after the tool's text", async () => {
    const sent: Record<string, unknown>[] = [];
    const model = new OpenAIChatModel({ model: "m", client: client([callScreenshot, say("Looks fine.")], sent) });
    const { result } = await screenshotSession(model);
    expect(result.finalText).toBe("Looks fine.");
    const messages = sent[1]?.messages as { role: string; content: unknown }[];
    expect(messages.slice(-2)).toEqual([
      { role: "tool", tool_call_id: "call_s", content: "Screenshot 1×1." },
      {
        role: "user",
        content: [
          { type: "text", text: "Picture returned by tool call call_s:" },
          { type: "image_url", image_url: { url: `data:image/png;base64,${PIXEL}` } },
        ],
      },
    ]);
  });

  it("leaves pictures out, and says so, once a text-only service has rejected them", async () => {
    const sent: Record<string, unknown>[] = [];
    const rejected = () =>
      new Response(JSON.stringify({ error: { message: "messages[3]: unknown variant `image_url`, expected `text`" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    const model = new OpenAIChatModel({ model: "m", client: client([callScreenshot, rejected(), say("I cannot see it."), say("Still here.")], sent) });
    const { session, result, events } = await screenshotSession(model);
    expect(result.finalText).toBe("I cannot see it.");
    expect(events).toContainEqual(expect.objectContaining({ type: "notice", code: "images_unsupported", detail: "m" }));
    const retried = sent[2]?.messages as { role: string; content: string }[];
    expect(retried.at(-1)).toEqual({
      role: "tool",
      tool_call_id: "call_s",
      content: "Screenshot 1×1.\n[A picture came with this but was left out: this model does not accept images.]",
    });

    await session.send("And now?");
    expect(sent).toHaveLength(4);
    expect(JSON.stringify(sent[3])).not.toContain("image_url");
  });

  it("sends it to the Responses API inside the function call's output", async () => {
    const sent: Record<string, unknown>[] = [];
    const done = (output: unknown[]) =>
      `event: response.completed\ndata: ${JSON.stringify({
        type: "response.completed",
        response: { id: "r", object: "response", status: "completed", output, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } },
      })}\n\n`;
    const model = new OpenAIResponsesModel({
      model: "m",
      client: client(
        [
          done([{ type: "function_call", id: "fc", call_id: "call_s", name: "browser_screenshot", arguments: "{}" }]),
          done([{ type: "message", id: "msg", role: "assistant", content: [{ type: "output_text", text: "Looks fine.", annotations: [] }] }]),
        ],
        sent,
      ),
    });
    const { result } = await screenshotSession(model);
    expect(result.finalText).toBe("Looks fine.");
    expect((sent[1]?.input as unknown[]).at(-1)).toEqual({
      type: "function_call_output",
      call_id: "call_s",
      output: [
        { type: "input_text", text: "Screenshot 1×1." },
        { type: "input_image", image_url: `data:image/png;base64,${PIXEL}` },
      ],
    });
  });
});

describe("HostService capabilities", () => {
  async function setup(turns: ReturnType<typeof turn>[], controls: Partial<HostServiceOptions>, dataDir?: string) {
    const home = dataDir ?? (await tempDir("neobot-home-"));
    const log = new EventLog();
    const model = new ScriptedModel(turns);
    const host = new HostService({ dataDir: home, secrets: new MemorySecretStore(), emit: log.emit, createModel: () => model, ...controls });
    return { host, log, model, dataDir: home };
  }
  const toolNames = (request: ModelTurnRequest | undefined) => (request?.tools ?? []).map((t) => t.name);

  it("gives a new task the browser tools by default and the computer tools only when switched on", async () => {
    const browser = new FakeBrowser();
    const computer = new FakeComputer();
    const { host, log, model } = await setup([turn([text("a")]), turn([text("b")])], { browser, computer });
    const workspace = await tempDir();

    const first = await host.createSession(workspace);
    let ended = log.next("run_end");
    await host.send(first.id, "hello");
    await ended;
    const names = toolNames(model.requests[0]);
    expect(names).toContain("browser_navigate");
    expect(names).not.toContain("computer");
    expect(names).toEqual([...names].sort());

    await host.updateSettings({ computerControl: true, browserControl: false });
    const second = await host.createSession(workspace);
    ended = log.next("run_end");
    await host.send(second.id, "hello");
    await ended;
    expect(toolNames(model.requests[1])).toEqual(expect.arrayContaining(["computer", "computer_apps"]));
    expect(toolNames(model.requests[1])).not.toContain("browser_navigate");
  });

  it("gives every task the client's own tools, prompts and environment, and tells a tool its project", async () => {
    const ping: Tool = {
      name: "canvas_ping",
      description: "Ping the canvas of this project.",
      schema: z.object({}),
      access: () => ({ kind: "connector", paths: [], summary: "ping", target: "canvas", readOnly: true }),
      run: async (_input, ctx) => `pong from ${ctx.workspace.root}`,
    };
    const workspaces: string[] = [];
    const { host, log, model } = await setup([turn([toolUse("p1", "canvas_ping", {})], "tool_use"), turn([text("Pinged.")])], {
      tools: [ping],
      systemPrompt: "You work on a canvas.",
      environment: async (workspace, { memory }) => {
        workspaces.push(workspace);
        return `<canvas-project>${workspace}</canvas-project>${memory}`;
      },
    });
    const workspace = await tempDir();
    const view = await host.createSession(workspace);
    const ended = log.next("run_end");
    await host.send(view.id, "ping it");
    await ended;

    const names = toolNames(model.requests[0]);
    expect(names).toContain("canvas_ping");
    expect(names).toContain("bash");
    expect(names).toEqual([...names].sort());
    expect(model.requests[0]?.system).toBe("You work on a canvas.");
    expect(workspaces).toEqual([view.workspace]);
    expect(JSON.stringify(model.requests[0]?.messages[0])).toContain(`<canvas-project>${view.workspace}</canvas-project>`);
    expect(JSON.stringify(model.requests[0]?.messages[0])).not.toContain("<environment>");
    expect(JSON.stringify(model.requests[1]?.messages.at(-1))).toContain(`pong from ${view.workspace}`);
  });

  it("keeps a task's tools the same after a restart, whatever the settings say by then", async () => {
    const workspace = await tempDir();
    const before = await setup([turn([text("a")])], { browser: new FakeBrowser(), computer: new FakeComputer() });
    await before.host.updateSettings({ computerControl: true });
    const view = await before.host.createSession(workspace);
    let ended = before.log.next("run_end");
    await before.host.send(view.id, "hello");
    await ended;
    expect(JSON.parse(await readFile(path.join(before.dataDir, "sessions", view.id, "capabilities.json"), "utf8"))).toEqual(["browser", "computer"]);

    const after = await setup([turn([text("b")])], {}, before.dataDir);
    await after.host.updateSettings({ computerControl: false, browserControl: false });
    ended = after.log.next("run_end");
    await after.host.send(view.id, "again");
    await ended;
    expect(toolNames(after.model.requests[0])).toEqual(toolNames(before.model.requests[0]));
  });

  it("asks before the agent uses a site or an app, names it, and passes the session to the computer", async () => {
    const browser = new FakeBrowser();
    const computer = new FakeComputer();
    const { host, log } = await setup(
      [
        turn([toolUse("b1", "browser_navigate", { url: "https://example.com/" })], "tool_use"),
        turn([toolUse("b2", "browser_click", { ref: "e1" }), toolUse("c1", "computer", { app: "Notes", action: "screenshot" })], "tool_use"),
        turn([text("Done.")]),
      ],
      { browser, computer },
    );
    await host.updateSettings({ computerControl: true });
    const view = await host.createSession(await tempDir());
    const asked: PermissionRequest[] = [];
    const ended = log.next("run_end");
    const answering = (async () => {
      for (let i = 0; i < 2; i++) {
        const { requestId, request } = await log.next("permission_request");
        asked.push(request);
        await host.answerPermission(requestId, "allow-always");
      }
    })();
    await host.send(view.id, "check the site, then my notes");
    await answering;
    expect((await ended).result).toMatchObject({ stopReason: "end_turn" });

    expect(asked).toEqual([
      { toolName: "browser_navigate", kind: "browser", summary: "open https://example.com/", target: "example.com", canAllowAlways: true },
      { toolName: "computer", kind: "computer", summary: "look at Notes", target: "Notes", canAllowAlways: true },
    ]);
    expect(browser.calls).toEqual(["navigate https://example.com/", 'click {"ref":"e1"}']);
    expect(computer.calls).toEqual([{ sessionId: view.id, action: { app: "Notes", action: "screenshot" } }]);
    expect((await host.openSession(view.id)).items.filter((i) => i.type === "tool")).toMatchObject([
      { name: "browser_navigate", status: "done" },
      { name: "browser_click", status: "done" },
      { name: "computer", status: "done", target: "Notes" },
    ]);
  });
});
