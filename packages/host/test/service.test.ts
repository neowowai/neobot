import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_SIDEBAR, type KeyCheck } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import type { ProviderId } from "@neobot/protocol";
import { MAX_PROJECTS, projectFolderName, withProject } from "../src/projects";
import {
  EncryptedFileSecretStore,
  HostService,
  MemorySecretStore,
  type SecretCipher,
  SettingsStore,
} from "../src";
import { EventLog, ScriptedModel, tempDir, text, toolUse, turn } from "./helpers";

/** Stands in for the OS keychain: reversible, and never stores the plain text. */
const fakeCipher: SecretCipher = {
  encrypt: (plain) => Buffer.from(`enc:${[...plain].reverse().join("")}`),
  decrypt: (data) => [...data.toString().slice(4)].reverse().join(""),
};

async function setup(turns: ReturnType<typeof turn>[] = []) {
  const dataDir = await tempDir("neobot-home-");
  const workspace = await tempDir();
  const log = new EventLog();
  const checks: { provider: ProviderId; apiKey: string; baseURL: string | null; model: string }[] = [];
  const model = new ScriptedModel(turns);
  const host = new HostService({
    dataDir,
    secrets: new MemorySecretStore(),
    emit: log.emit,
    createModel: () => model,
    checkKey: async (provider, options): Promise<KeyCheck> => {
      checks.push({ provider, ...options });
      const ok = options.apiKey === "sk-ant-good-key-1234";
      return { ok, code: ok ? "ok" : "rejected" };
    },
    listModels: async (provider) => (provider === "openai-compatible" ? ["model-b", "model-a"] : []),
  });
  return { host, log, dataDir, workspace, checks, model };
}

describe("HostService keys", () => {
  it("saves, describes, checks and removes a key without exposing it", async () => {
    const { host, checks } = await setup();
    expect(await host.getKeyStatus("anthropic")).toEqual({ provider: "anthropic", configured: false, hint: null });

    const saved = await host.saveKey("anthropic", "  sk-ant-good-key-1234 \n");
    expect(saved).toEqual({ provider: "anthropic", configured: true, hint: "sk-ant-…1234" });

    await host.updateProvider("anthropic", { baseURL: "https://gateway.example.com/" });
    expect(await host.checkKey("anthropic", null)).toMatchObject({ ok: true });
    expect(checks.at(-1)).toEqual({
      provider: "anthropic",
      apiKey: "sk-ant-good-key-1234",
      baseURL: "https://gateway.example.com",
      model: "claude-opus-5-5",
    });
    expect(await host.checkKey("anthropic", "sk-ant-other")).toMatchObject({ ok: false });

    expect(await host.removeKey("anthropic")).toMatchObject({ configured: false });
    expect(await host.checkKey("anthropic", null)).toMatchObject({ ok: false });
  });

  it("keeps a separate key, endpoint and model for each provider", async () => {
    const { host, checks } = await setup();
    await host.saveKey("openai-compatible", "sk-gateway-key-9876");
    await host.updateProvider("openai-compatible", { baseURL: "https://gateway.example.com", model: "model-a" });

    expect(await host.getKeyStatus("openai-compatible")).toMatchObject({ configured: true, hint: "sk-…9876" });
    expect(await host.getKeyStatus("anthropic")).toMatchObject({ configured: false });
    expect(await host.listModels("openai-compatible")).toEqual(["model-b", "model-a"]);
    expect(await host.listModels("openai")).toEqual([]);

    await host.checkKey("openai-compatible", null);
    expect(checks.at(-1)).toEqual({
      provider: "openai-compatible",
      apiKey: "sk-gateway-key-9876",
      baseURL: "https://gateway.example.com/v1",
      model: "model-a",
    });
    await expect(host.saveKey("gemini" as ProviderId, "sk-whatever-123")).rejects.toThrow(/Unknown provider/);
  });

  it("will not start a task before a model is chosen for the provider", async () => {
    const { host, workspace } = await setup();
    await host.updateSettings({ provider: "openai" });
    await expect(host.createSession(workspace)).rejects.toThrow(/Choose a model for OpenAI/);
  });

  it("rejects text that cannot be a key", async () => {
    const { host } = await setup();
    await expect(host.saveKey("anthropic", "two words here")).rejects.toThrow(/does not look like an API key/);
    await expect(host.saveKey("anthropic", "")).rejects.toThrow();
  });

  it("encrypts keys on disk with the given cipher", async () => {
    const dir = await tempDir();
    const file = path.join(dir, "secrets.json");
    const store = new EncryptedFileSecretStore(file, fakeCipher);
    await store.set("anthropic.apiKey", "sk-ant-secret-value");

    expect(await readFile(file, "utf8")).not.toContain("sk-ant-secret-value");
    expect(await new EncryptedFileSecretStore(file, fakeCipher).get("anthropic.apiKey")).toBe("sk-ant-secret-value");
    await store.delete("anthropic.apiKey");
    expect(await store.get("anthropic.apiKey")).toBeNull();
  });
});

describe("SettingsStore", () => {
  it("falls back to defaults for broken values and reads the older single-provider layout", async () => {
    const home = await tempDir();
    await writeFile(
      path.join(home, "settings.json"),
      JSON.stringify({ effort: "extreme", model: "claude-sonnet-5-5", anthropicBaseURL: "https://proxy.example.com" }),
    );
    const store = new SettingsStore(home);
    expect(await store.get()).toMatchObject({
      provider: "anthropic",
      effort: "high",
      providers: {
        anthropic: { model: "claude-sonnet-5-5", baseURL: "https://proxy.example.com" },
        openai: { model: "", baseURL: null },
      },
    });
  });

  it("keeps the sidebar layout, field by field, and rejects a broken one", async () => {
    const home = await tempDir();
    await writeFile(
      path.join(home, "settings.json"),
      JSON.stringify({ sidebar: { groupBy: "date", sortBy: "alphabetical", limit: 7, sections: [{ id: "", name: "x" }] } }),
    );
    const store = new SettingsStore(home);
    expect((await store.get()).sidebar).toEqual({ groupBy: "date", sortBy: "updated", limit: 10, sections: [] });

    const sections = [{ id: "s1", name: "Release", sessionIds: ["a", "b"] }];
    await store.update({ sidebar: { groupBy: "none", sortBy: "created", limit: null, sections } });
    expect((await new SettingsStore(home).get()).sidebar).toEqual({ groupBy: "none", sortBy: "created", limit: null, sections });
    await expect(store.update({ sidebar: { ...DEFAULT_SIDEBAR, limit: 7 as never } })).rejects.toThrow(/Invalid settings/);
    await expect(
      store.update({ sidebar: { ...DEFAULT_SIDEBAR, sections: [{ id: "s2", name: "  ", sessionIds: [] }] } }),
    ).rejects.toThrow(/Invalid settings/);
  });

  it("rejects bad updates and tidies base URLs", async () => {
    const store = new SettingsStore(await tempDir());
    await expect(store.update({ effort: "extreme" as never })).rejects.toThrow(/Invalid settings/);
    await expect(store.update({ surprise: true } as never)).rejects.toThrow(/Invalid settings/);
    await expect(store.updateProvider("openai", { baseURL: "ftp://example.com" })).rejects.toThrow(/Invalid settings/);

    await store.updateProvider("anthropic", { baseURL: "https://proxy.example.com/" });
    await store.updateProvider("openai-compatible", { baseURL: " https://gateway.example.com " });
    await store.updateProvider("openai", { baseURL: "https://openai-proxy.example.com/custom/v1/" });
    const saved = await new SettingsStore(store.file.replace(/settings\.json$/, "")).get();
    expect(saved.providers).toMatchObject({
      anthropic: { baseURL: "https://proxy.example.com" },
      "openai-compatible": { baseURL: "https://gateway.example.com/v1" },
      openai: { baseURL: "https://openai-proxy.example.com/custom/v1" },
    });
    await store.updateProvider("openai-compatible", { baseURL: "" });
    expect((await store.get()).providers["openai-compatible"].baseURL).toBeNull();
  });
});

describe("projects", () => {
  it("adds a folder as a project, moves it up when added again, and refuses what is not a folder", async () => {
    const { host, workspace } = await setup();
    const other = await tempDir();
    const first = await host.addProject(workspace);
    expect(first.project).toMatchObject({ path: workspace, name: null, hidden: false });
    expect(first.settings.lastWorkspace).toBe(workspace);
    await host.addProject(other);
    const again = await host.addProject(`${workspace}/`);
    expect(again.settings.projects.map((p) => p.path)).toEqual([workspace, other]);
    expect(again.project.openedAt >= first.project.openedAt).toBe(true);
    await writeFile(path.join(workspace, "notes.txt"), "x");
    await expect(host.addProject(path.join(workspace, "notes.txt"))).rejects.toThrow(/is not a folder/);
    await expect(host.addProject(path.join(workspace, "missing"))).rejects.toThrow(/is not a folder/);
  });

  it("makes a new project folder, and its parent, but never over an existing folder or with a path for a name", async () => {
    const { host } = await setup();
    const root = await tempDir();
    const parent = path.join(root, "Documents", "NeoBot");
    const { project, settings } = await host.createProject(parent, "  my app  ");
    expect(project.path).toBe(path.join(parent, "my app"));
    expect((await stat(project.path)).isDirectory()).toBe(true);
    expect(settings.lastWorkspace).toBe(project.path);
    expect(await host.listDirectory(project.path, "")).toEqual([]);

    await expect(host.createProject(parent, "my app")).rejects.toThrow(/already a folder named “my app”/);
    for (const name of ["", "  ", "..", "a/b", "a\\b", "what?", "trailing."]) {
      await expect(host.createProject(parent, name)).rejects.toThrow();
    }
    expect(await readdir(parent)).toEqual(["my app"]);
  });

  it("renames and hides a project without touching the folder, and a new task shows it again", async () => {
    const { host, workspace } = await setup();
    await host.addProject(workspace);
    let settings = await host.updateProject(workspace, { name: "  Website  " });
    expect(settings.projects[0]).toMatchObject({ name: "Website", hidden: false });
    settings = await host.updateProject(workspace, { name: null, hidden: true });
    expect(settings.projects[0]).toMatchObject({ name: null, hidden: true });
    expect((await stat(workspace)).isDirectory()).toBe(true);

    await host.createSession(workspace);
    expect((await host.getSettings()).projects).toMatchObject([{ path: workspace, hidden: false }]);
    await expect(host.updateProject(await tempDir(), { hidden: true })).rejects.toThrow(/not one of your projects/);
  });

  it("makes the folder of a task a project, so tasks from before projects can be renamed and hidden", async () => {
    const { host, log, workspace, dataDir } = await setup([turn([text("Hi there.")])]);
    const { id } = await host.createSession(workspace);
    expect((await host.getSettings()).projects).toMatchObject([{ path: workspace, name: null, hidden: false }]);
    const ended = log.next("run_end");
    await host.send(id, "say hi");
    await ended;

    const settingsFile = path.join(dataDir, "settings.json");
    const saved = JSON.parse(await readFile(settingsFile, "utf8"));
    await writeFile(settingsFile, JSON.stringify({ ...saved, projects: [] }));
    const reopened = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: () => {} });
    const settings = await reopened.updateProject(workspace, { hidden: true });
    expect(settings.projects).toMatchObject([{ path: workspace, hidden: true }]);
  });

  it("lets the file browser open an added project that is not the last folder chosen", async () => {
    const { host, workspace } = await setup();
    const other = await tempDir();
    await writeFile(path.join(workspace, "a.txt"), "a");
    await host.addProject(workspace);
    await host.addProject(other);
    expect((await host.listDirectory(workspace, "")).map((e) => e.name)).toEqual(["a.txt"]);
    await expect(host.listDirectory(await tempDir(), "")).rejects.toThrow(/not one of your project folders/);
  });

  it("reads saved projects one by one, dropping broken and repeated ones", async () => {
    const home = await tempDir();
    const good = { path: "/code/app", name: null, openedAt: "2026-11-30T10:00:00.000Z", hidden: false };
    await writeFile(
      path.join(home, "settings.json"),
      JSON.stringify({ projects: [good, { path: "/code/blog", name: 3 }, { ...good, name: "Again" }, "x"] }),
    );
    expect((await new SettingsStore(home).get()).projects).toEqual([good]);
  });

  it("keeps at most the limit, dropping hidden projects and those opened longest ago first", () => {
    const at = (i: number) => new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
    const many = Array.from({ length: MAX_PROJECTS }, (_, i) => ({ path: `/p${i}`, name: null, openedAt: at(i + 10), hidden: i === 50 }));
    const next = withProject(many, "/new", at(999), true);
    expect(next).toHaveLength(MAX_PROJECTS);
    expect(next.some((p) => p.path === "/p50")).toBe(false);
    expect(next.at(-1)).toMatchObject({ path: "/new", hidden: false });
    const twice = withProject(next, "/newer", at(1000), true);
    expect(twice.some((p) => p.path === "/p0")).toBe(false);
  });

  it("accepts a folder name every system can use", () => {
    expect(projectFolderName("  Plan B  ")).toBe("Plan B");
    expect(projectFolderName("项目 一")).toBe("项目 一");
    expect(() => projectFolderName("x".repeat(81))).toThrow(/under 80/);
    expect(() => projectFolderName("a:b")).toThrow(/cannot contain/);
  });
});

describe("HostService sessions", () => {
  it("runs a message, asks for approval through events, and lists the session", async () => {
    const { host, log, workspace } = await setup([
      turn([text("Writing it."), toolUse("t1", "write_file", { path: "hello.txt", content: "hi\n" })], "tool_use"),
      turn([text("Done.")]),
    ]);
    const view = await host.createSession(workspace);
    expect(view).toMatchObject({ workspace, busy: false, items: [], permissionMode: "ask" });

    const asked = log.next("permission_request");
    await host.send(view.id, "make hello.txt\nwith hi in it");
    const request = await asked;
    expect(request.request).toMatchObject({ toolName: "write_file", kind: "edit", summary: "write hello.txt", target: "hello.txt" });
    expect((await host.openSession(view.id)).pendingPermissions).toHaveLength(1);

    const ended = log.next("run_end");
    await host.answerPermission(request.requestId, "allow");
    expect((await ended).result).toMatchObject({ stopReason: "end_turn", finalText: "Done." });

    expect(await readFile(path.join(workspace, "hello.txt"), "utf8")).toBe("hi\n");
    const after = await host.openSession(view.id);
    expect(after.busy).toBe(false);
    expect(after.pendingPermissions).toEqual([]);
    expect(after.items).toEqual([
      { type: "user", text: "make hello.txt\nwith hi in it", at: 0 },
      { type: "assistant", text: "Writing it." },
      {
        type: "tool",
        id: "t1",
        name: "write_file",
        summary: "write hello.txt",
        target: "hello.txt",
        status: "done",
        preview: expect.any(String),
      },
      { type: "assistant", text: "Done." },
    ]);
    expect(await host.listSessions()).toEqual([expect.objectContaining({ id: view.id, title: "make hello.txt" })]);
    expect(log.events.filter((e) => e.type === "agent").length).toBeGreaterThan(0);
  });

  it("denies the waiting approval when the user stops the run", async () => {
    const { host, log, workspace } = await setup([
      turn([toolUse("t1", "bash", { command: "touch made.txt" })], "tool_use"),
      turn([text("unreachable")]),
    ]);
    const { id } = await host.createSession(workspace);
    const asked = log.next("permission_request");
    await host.send(id, "make a file");
    await asked;

    const ended = log.next("run_end");
    await host.stop(id);
    expect((await ended).result?.stopReason).toBe("aborted");
    expect(log.events.some((e) => e.type === "permission_settled")).toBe(true);
    expect((await host.openSession(id)).items.at(-1)).toMatchObject({ type: "tool", status: "error" });
  });

  it("reports a failed model call as a run_end error", async () => {
    const { host, log, workspace } = await setup([]);
    const { id } = await host.createSession(workspace);
    const ended = log.next("run_end");
    await host.send(id, "hello");
    expect(await ended).toMatchObject({ result: null, error: { kind: "other", detail: "ScriptedModel ran out of turns" } });
  });

  it("reopens a saved session from another host instance", async () => {
    const first = await setup([turn([text("Hi there.")])]);
    const { id } = await first.host.createSession(first.workspace);
    const ended = first.log.next("run_end");
    await first.host.send(id, "say hi");
    await ended;

    const second = new HostService({
      dataDir: first.dataDir,
      secrets: new MemorySecretStore(),
      emit: () => {},
      createModel: () => new ScriptedModel([]),
    });
    const view = await second.openSession(id);
    expect(view).toMatchObject({ id, workspace: first.workspace, title: "say hi" });
    expect(view.items).toEqual([
      { type: "user", text: "say hi", at: 0 },
      { type: "assistant", text: "Hi there." },
    ]);
    await expect(second.openSession("../../etc")).rejects.toThrow(/no longer exists/);
  });

  it("summarizes a session when asked, as a run of its own, and reports how full its context is", async () => {
    const { host, log, workspace } = await setup([turn([text("Hi there.")]), turn([text("<summary>They greeted each other.</summary>")])]);
    await host.updateProvider("anthropic", { contextWindow: 50_000 });
    const { id, contextWindow } = await host.createSession(workspace);
    expect(contextWindow).toBe(50_000);
    let ended = log.next("run_end");
    await host.send(id, "say hi");
    await ended;

    ended = log.next("run_end");
    await host.compact(id);
    expect(await ended).toMatchObject({ result: { stopReason: "end_turn", turns: 0 }, error: null });
    const view = await host.openSession(id);
    expect(view.items.at(-1)).toEqual({ type: "compaction", summary: "They greeted each other." });
    expect(view.busy).toBe(false);
    expect(view.contextTokens).toBeGreaterThan(0);

    await host.updateProvider("anthropic", { contextWindow: null });
    expect((await host.openSession(id)).contextWindow).toBe(128_000);
    await expect(host.updateProvider("anthropic", { contextWindow: 10 })).rejects.toThrow(/Invalid settings/);
    await expect(host.updateProvider("anthropic", { contextWindow: 1.5 })).rejects.toThrow(/Invalid settings/);
  });

  it("refuses a workspace that is not a folder", async () => {
    const { host, workspace } = await setup();
    await expect(host.createSession(path.join(workspace, "missing"))).rejects.toThrow(/is not a folder/);
  });
});

describe("HostService checklist and undo", () => {
  it("streams checklist updates, keeps them out of the transcript, and restores them on reopen", async () => {
    const todos = [
      { content: "Read the code", status: "completed" },
      { content: "Fix the bug", status: "in_progress" },
    ];
    const { host, log, workspace, dataDir } = await setup([
      turn([toolUse("t1", "todo_write", { todos })], "tool_use"),
      turn([text("Working on it.")]),
    ]);
    await host.updateSettings({ permissionMode: "accept-edits" });
    const { id } = await host.createSession(workspace);
    const ended = log.next("run_end");
    await host.send(id, "fix it");
    await ended;

    expect(log.events).toContainEqual({ type: "agent", sessionId: id, event: { type: "todos", todos } });
    const view = await host.openSession(id);
    expect(view.todos).toEqual(todos);
    expect(view.items.map((i) => i.type)).toEqual(["user", "assistant"]);

    const reopened = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: () => {}, createModel: () => new ScriptedModel([]) });
    expect((await reopened.openSession(id)).todos).toEqual(todos);
  });

  it("reports undo as counts instead of sentences", async () => {
    const { host, log, workspace } = await setup([
      turn([toolUse("t1", "write_file", { path: "a.txt", content: "a" })], "tool_use"),
      turn([text("ok")]),
    ]);
    await host.updateSettings({ permissionMode: "accept-edits" });
    const { id } = await host.createSession(workspace);
    expect(await host.undo(id)).toBeNull();
    const ended = log.next("run_end");
    await host.send(id, "make a.txt");
    await ended;
    expect(await host.undo(id)).toEqual({ files: 1, label: "make a.txt" });
  });
});

describe("data folder and unreadable keys", () => {
  it("moves the old ~/.twin folder to ~/.neobot once, and never over an existing one", async () => {
    const { mkdir, writeFile: write, readFile: read, access } = await import("node:fs/promises");
    const { migrateLegacyDataDir } = await import("../src");
    const saved = process.env.NEOBOT_HOME;
    delete process.env.NEOBOT_HOME;
    try {
      const home = await tempDir();
      await mkdir(path.join(home, ".twin", "sessions"), { recursive: true });
      await write(path.join(home, ".twin", "settings.json"), "{}");
      expect(await migrateLegacyDataDir(home)).toBe(true);
      expect(await read(path.join(home, ".neobot", "settings.json"), "utf8")).toBe("{}");
      await expect(access(path.join(home, ".twin"))).rejects.toThrow();

      await mkdir(path.join(home, ".twin"));
      expect(await migrateLegacyDataDir(home)).toBe(false);
    } finally {
      if (saved !== undefined) process.env.NEOBOT_HOME = saved;
    }
  });

  it("reads a key the OS can no longer decrypt as missing", async () => {
    const file = path.join(await tempDir(), "secrets.json");
    await new EncryptedFileSecretStore(file, fakeCipher).set("anthropic.apiKey", "sk-ant-old-key");
    const broken: SecretCipher = {
      encrypt: fakeCipher.encrypt,
      decrypt: () => {
        throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
      },
    };
    expect(await new EncryptedFileSecretStore(file, broken).get("anthropic.apiKey")).toBeNull();
  });
});

describe("HostService model gateway", () => {
  const BASE = "https://gw.example.com/agent/open/llm/v1";

  /** A gateway in this process, reached only through the client's fetch: nothing leaves the machine. */
  async function gatewaySetup() {
    const dataDir = await tempDir("neobot-home-");
    const workspace = await tempDir();
    const log = new EventLog();
    const account = { signedIn: false };
    const sent: { url: string; body: Record<string, unknown> | null }[] = [];
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      sent.push({ url, body: init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null });
      if (url === `${BASE}/models`) {
        return Response.json({ object: "list", data: [{ id: "gw-chat", object: "model", created: 1, owned_by: "gw" }] });
      }
      if (url === `${BASE}/chat/completions`) {
        const chunk = (delta: unknown, finish: string | null, usage?: unknown) =>
          `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model: "gw-chat", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`;
        const body =
          chunk({ role: "assistant", content: "Hello from the gateway." }, null) +
          chunk({}, "stop", { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }) +
          "data: [DONE]\n\n";
        return new Response(body, { headers: { "content-type": "text/event-stream" } });
      }
      return new Response("not here", { status: 404 });
    }) as typeof globalThis.fetch;
    const host = new HostService({
      dataDir,
      secrets: new MemorySecretStore(),
      emit: log.emit,
      gateway: { name: "Neowow", baseURL: BASE, fetch, signedIn: () => account.signedIn },
    });
    return { host, log, workspace, account, sent };
  }

  it("is configured while the client has the user signed in, lists its models through its fetch, and takes no key", async () => {
    const { host, account, sent } = await gatewaySetup();
    expect(await host.getKeyStatus("gateway")).toEqual({ provider: "gateway", configured: false, hint: null });
    expect(await host.listModels("gateway")).toEqual([]);
    expect(await host.checkKey("gateway", null)).toEqual({ ok: false, code: "no_key" });
    expect(sent).toEqual([]);

    account.signedIn = true;
    expect(await host.getKeyStatus("gateway")).toEqual({ provider: "gateway", configured: true, hint: null });
    expect(await host.listModels("gateway")).toEqual(["gw-chat"]);
    expect(sent.at(-1)?.url).toBe(`${BASE}/models`);
    expect(await host.checkKey("gateway", null)).toMatchObject({ ok: true, models: ["gw-chat"] });

    await expect(host.saveKey("gateway", "sk-some-key-1234")).rejects.toThrow(/takes no key/);
    expect(await host.removeKey("gateway")).toMatchObject({ configured: true });
  });

  it("is never configured when the client offers no gateway", async () => {
    const host = new HostService({ dataDir: await tempDir("neobot-home-"), secrets: new MemorySecretStore(), emit: () => {} });
    expect(await host.getKeyStatus("gateway")).toMatchObject({ configured: false });
    expect(await host.listModels("gateway")).toEqual([]);
  });

  it("runs turns through the gateway, and says the user is signed out rather than that a key is missing", async () => {
    const { host, log, workspace, account, sent } = await gatewaySetup();
    account.signedIn = true;
    await host.updateSettings({ provider: "gateway" });
    await expect(host.createSession(workspace)).rejects.toThrow(/Choose a model for Neowow/);
    await host.updateProvider("gateway", { model: "gw-chat" });
    const { id } = await host.createSession(workspace);

    let ended = log.next("run_end");
    await host.send(id, "hi");
    expect((await ended).result).toMatchObject({ stopReason: "end_turn", finalText: "Hello from the gateway." });
    const chat = sent.find((s) => s.url === `${BASE}/chat/completions`);
    expect(chat?.body).toMatchObject({ model: "gw-chat", stream: true });

    account.signedIn = false;
    ended = log.next("run_end");
    await host.send(id, "again");
    expect(await ended).toMatchObject({ result: null, error: { kind: "no_key", detail: "Not signed in to Neowow." } });
  });
});
