import { afterEach, describe, expect, it } from "vitest";
import { HostService, MemorySecretStore } from "../src";
import type { Message, ToolResultBlock } from "../src/model/types";
import { startOAuthServer as oauthServer } from "./fixtures/oauth-server.mjs";
import { EventLog, ScriptedModel, tempDir, text, toolUse, turn } from "./helpers";

/** Stands in for the browser: follows the authorization page's redirect back to NeoBot. */
function browser(opened: string[]) {
  return async (url: string) => {
    opened.push(url);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`the callback answered ${res.status}`);
  };
}

function results(message: Message | undefined): ToolResultBlock[] {
  const content = message?.content;
  return (Array.isArray(content) ? content : []).filter((b) => b.type === "tool_result") as ToolResultBlock[];
}

describe("connector sign-in", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  it("signs in with OAuth in the browser only when asked, and keeps the sign-in across restarts", async () => {
    const server = await oauthServer();
    const dataDir = await tempDir("neobot-home-");
    const secrets = new MemorySecretStore();
    const opened: string[] = [];
    const host = new HostService({ dataDir, secrets, emit: () => {}, openExternal: browser(opened) });
    cleanups.push(server.close, () => host.dispose());

    const input = { name: "Secure", transport: "http" as const, url: server.url, command: null, args: [], env: {}, headers: {} };
    const [saved] = await host.saveConnector(input, null);
    const id = saved?.id ?? "";
    const tested = await host.testConnector(id);
    expect(tested.status).toMatchObject({ state: "error", code: "auth" });
    expect(tested.signedIn).toBe(false);
    expect(opened).toEqual([]);

    const signedIn = await host.signInConnector(id);
    expect(opened).toHaveLength(1);
    expect(new URL(opened[0] ?? "").searchParams.get("redirect_uri")).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(signedIn).toMatchObject({ signedIn: true, status: { state: "connected", tools: [{ name: "whoami" }] } });
    expect(await secrets.get(`connector.${id}.oauth`)).toContain("access_token");

    const restarted = new HostService({ dataDir, secrets, emit: () => {} });
    cleanups.push(() => restarted.dispose());
    expect((await restarted.testConnector(id)).status.state).toBe("connected");

    expect((await restarted.signOutConnector(id)).signedIn).toBe(false);
    expect((await restarted.testConnector(id)).status).toMatchObject({ state: "error", code: "auth" });
  }, 30_000);

  it("lets the agent add a connector, sign in and use it in the same task, asking first", async () => {
    const server = await oauthServer();
    const dataDir = await tempDir("neobot-home-");
    const log = new EventLog();
    const model = new ScriptedModel([
      turn([toolUse("t1", "connector_add", { name: "secure", url: server.url })], "tool_use"),
      turn([toolUse("t2", "connector_call", { connector: "secure", tool: "whoami" })], "tool_use"),
      turn([text("done")]),
      turn([text("ok")]),
    ]);
    const opened: string[] = [];
    const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: log.emit, createModel: () => model, openExternal: browser(opened) });
    cleanups.push(server.close, () => host.dispose());

    const view = await host.createSession(await tempDir());
    const asked = log.next("permission_request");
    const ended = log.next("run_end");
    await host.send(view.id, "connect the secure server, then ask it who I am");
    const first = await asked;
    expect(first.request).toMatchObject({ toolName: "connector_add", kind: "connector", target: `secure · ${server.url}` });
    const askedAgain = log.next("permission_request");
    await host.answerPermission(first.requestId, "allow");
    const second = await askedAgain;
    expect(second.request).toMatchObject({ toolName: "connector_call", target: "secure · whoami" });
    await host.answerPermission(second.requestId, "allow");
    await ended;

    expect(opened).toHaveLength(1);
    const messages = model.requests[2]?.messages ?? [];
    const added = results(messages[2])[0];
    expect(added?.is_error).toBeFalsy();
    expect(added?.content).toContain("secure is connected");
    expect(added?.content).toContain("- whoami: Says whether the caller signed in.");
    expect(results(messages[4])[0]?.content).toBe("signed in");
    expect((model.requests[0]?.tools ?? []).map((t) => t.name)).toEqual(expect.arrayContaining(["connector_add", "connector_call", "connector_list"]));

    const next = await host.createSession(await tempDir());
    const nextEnded = log.next("run_end");
    await host.send(next.id, "hi");
    await nextEnded;
    expect((model.requests[3]?.tools ?? []).map((t) => t.name)).toContain("mcp__secure__whoami");
  }, 30_000);
});
