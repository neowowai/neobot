import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SseError, SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ErrorCode, McpError, type Tool as McpTool } from "@modelcontextprotocol/sdk/types.js";
import type { ConnectorStatus, ConnectorTool, ConnectorTransport } from "@neobot/protocol";
import { z } from "zod";
import { defineTool, type Tool, ToolError } from "../tools/types";
import { ConnectorOAuth, listenForCallback, type OAuthStore, SignInRequired } from "./oauth";

const CONNECT_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 300_000;
const MAX_TOOLS = 500;
const MAX_DESCRIPTION = 2048;
const STDERR_KEPT_CHARS = 4000;
/** Anthropic and OpenAI both cap tool names at 64 characters of [A-Za-z0-9_-]. */
const MAX_TOOL_NAME = 64;

/** A server as Claude Desktop's and Claude Code's `mcpServers` describe it. */
export interface ServerConfig {
  transport: ConnectorTransport;
  command: string | null;
  args: string[];
  url: string | null;
  env: Record<string, string>;
  headers: Record<string, string>;
}

const stringMap = z.record(z.string(), z.string());
const stdioServer = z.object({
  type: z.literal("stdio").optional(),
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: stringMap.optional(),
});
const remoteServer = z.object({
  type: z.enum(["http", "streamable-http", "streamableHttp", "sse"]).optional(),
  url: z.string().min(1),
  headers: stringMap.optional(),
});

/**
 * Reads `{ "mcpServers": { name: server } }`, or the inner object alone. Servers that do not
 * parse are reported in `problems` by name.
 */
export function parseServers(value: unknown): { servers: Record<string, ServerConfig>; problems: string[] } {
  const record = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
  const outer = record(value);
  const entries = record(outer?.mcpServers) ?? outer ?? {};
  const servers: Record<string, ServerConfig> = {};
  const problems: string[] = [];
  for (const [name, raw] of Object.entries(entries)) {
    const stdio = stdioServer.safeParse(raw);
    if (stdio.success) {
      const { command, args = [], env = {} } = stdio.data;
      servers[name] = { transport: "stdio", command, args, url: null, env, headers: {} };
      continue;
    }
    const remote = remoteServer.safeParse(raw);
    if (remote.success) {
      const { type, url, headers = {} } = remote.data;
      servers[name] = { transport: type === "sse" ? "sse" : "http", command: null, args: [], url, env: {}, headers };
      continue;
    }
    problems.push(name);
  }
  return { servers, problems };
}

/** `${NAME}` and `${NAME:-default}`, as Claude Code expands them; unknown names are left as written. */
export function expandPlaceholders(text: string, vars: Readonly<Record<string, string | undefined>>): string {
  return text.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (match, name: string, fallback?: string) => vars[name] ?? fallback ?? match);
}

/** A connector ready to start: secrets and placeholders filled in. */
export interface ConnectorDefinition extends ServerConfig {
  id: string;
  name: string;
  /** Where a `stdio` server starts; the home folder when null. */
  cwd: string | null;
  plugin: string | null;
  enabled: boolean;
}

/** A connector's failure, with what the user should see. */
export class ConnectorError extends Error {
  constructor(
    readonly code: "auth" | "timeout" | "other",
    message: string,
  ) {
    super(message);
  }
}

interface Connection {
  client: Client;
  tools: McpTool[];
}

interface Live {
  key: string;
  promise: Promise<Connection>;
}

/**
 * Keeps one connection per connector, shared by every session, and opens it on first use.
 * A connection whose definition changed is replaced on its next use. Remote connectors use
 * the OAuth sign-in kept in `oauth`, refreshing it as needed; only {@link signIn} asks the user.
 */
export class ConnectorManager {
  private readonly live = new Map<string, Live>();
  private readonly statuses = new Map<string, ConnectorStatus>();

  constructor(private readonly oauth: (id: string) => OAuthStore) {}

  status(id: string): ConnectorStatus {
    return this.statuses.get(id) ?? { state: "idle" };
  }

  /** The server's tools, connecting first if needed; `fresh` reconnects. */
  async tools(def: ConnectorDefinition, fresh = false): Promise<McpTool[]> {
    return (await this.connection(def, fresh)).tools;
  }

  async call(def: ConnectorDefinition, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const { client } = await this.connection(def);
    const result = await client.callTool({ name: tool, arguments: args }, undefined, {
      signal,
      timeout: CALL_TIMEOUT_MS,
      resetTimeoutOnProgress: true,
    });
    return resultText(result);
  }

  /**
   * Signs in to a remote connector: `openURL` shows the authorization page, and this waits
   * for the browser to come back to a loopback address, then connects.
   */
  async signIn(def: ConnectorDefinition, openURL: (url: string) => Promise<void>, signal?: AbortSignal): Promise<McpTool[]> {
    if (def.transport === "stdio") throw new ConnectorError("other", "Only remote connectors sign in.");
    await this.close(def.id);
    const store = this.oauth(def.id);
    const saved = await store.load();
    const callback = await listenForCallback(saved.redirectUrl ? Number(new URL(saved.redirectUrl).port) || null : null, signal);
    this.statuses.set(def.id, { state: "authorizing" });
    try {
      // A client registered for another loopback port cannot use this one: register again.
      if (saved.redirectUrl !== callback.redirectUrl) await store.save({ redirectUrl: callback.redirectUrl });
      const provider = new ConnectorOAuth(store, { redirectUrl: callback.redirectUrl, state: callback.state, open: (url) => openURL(url.href) });
      const transport = remoteTransport(def, provider);
      const client = new Client(CLIENT_INFO);
      try {
        await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
      } catch (err) {
        if (!(err instanceof UnauthorizedError)) throw connectError(err, def, "");
        await transport.finishAuth(await callback.code);
      } finally {
        await client.close().catch(() => {});
      }
    } catch (err) {
      const failure = err instanceof ConnectorError ? err : new ConnectorError("auth", (err as Error).message);
      this.statuses.set(def.id, { state: "error", code: failure.code, detail: failure.message });
      throw failure;
    } finally {
      callback.close();
    }
    return this.tools(def, true);
  }

  async close(id: string): Promise<void> {
    const live = this.live.get(id);
    this.live.delete(id);
    this.statuses.delete(id);
    if (live) await live.promise.then((c) => c.client.close(), () => {});
  }

  async closeAll(): Promise<void> {
    await this.closeMatching("");
  }

  async closeMatching(prefix: string): Promise<void> {
    const ids = new Set([...this.live.keys(), ...this.statuses.keys()].filter((id) => id.startsWith(prefix)));
    await Promise.all([...ids].map((id) => this.close(id)));
  }

  private connection(def: ConnectorDefinition, fresh = false): Promise<Connection> {
    const key = definitionKey(def);
    const current = this.live.get(def.id);
    if (current && current.key === key && !fresh) return current.promise;
    if (current) void current.promise.then((c) => c.client.close(), () => {});

    const stderr = { text: "" };
    const entry: Live = {
      key,
      promise: open(def, this.oauth(def.id), stderr, () => {
        if (this.live.get(def.id) !== entry) return;
        this.live.delete(def.id);
        this.statuses.set(def.id, { state: "error", code: "other", detail: withOutput("The server stopped.", stderr.text) });
      }),
    };
    this.live.set(def.id, entry);
    this.statuses.set(def.id, { state: "connecting" });
    entry.promise.then(
      (c) => {
        if (this.live.get(def.id) === entry) this.statuses.set(def.id, { state: "connected", tools: c.tools.map(toolInfo) });
      },
      (err: ConnectorError) => {
        if (this.live.get(def.id) !== entry) return;
        this.live.delete(def.id);
        this.statuses.set(def.id, { state: "error", code: err.code, detail: err.message });
      },
    );
    return entry.promise;
  }
}

const CLIENT_INFO = { name: "neobot", version: "0.0.0" };

async function open(def: ConnectorDefinition, oauth: OAuthStore, stderr: { text: string }, onClosed: () => void): Promise<Connection> {
  const client = new Client(CLIENT_INFO);
  let connected = false;
  try {
    const transport =
      def.transport === "stdio"
        ? stdioTransport(def, stderr)
        : remoteTransport(def, new ConnectorOAuth(oauth, undefined, (await oauth.load()).redirectUrl));
    client.onclose = () => {
      if (connected) onClosed();
    };
    await client.connect(transport, { timeout: CONNECT_TIMEOUT_MS });
    const tools: McpTool[] = [];
    if (client.getServerCapabilities()?.tools) {
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : {}, { timeout: CONNECT_TIMEOUT_MS });
        tools.push(...page.tools);
        cursor = page.nextCursor;
      } while (cursor && tools.length < MAX_TOOLS);
    }
    connected = true;
    return { client, tools: tools.slice(0, MAX_TOOLS) };
  } catch (err) {
    await client.close().catch(() => {});
    throw connectError(err, def, stderr.text);
  }
}

function stdioTransport(def: ConnectorDefinition, stderr: { text: string }): Transport {
  if (!def.command) throw new ConnectorError("other", "No command is set.");
  const transport = new StdioClientTransport({
    command: def.command,
    args: def.args,
    env: def.env,
    cwd: def.cwd ?? os.homedir(),
    stderr: "pipe",
  });
  transport.stderr?.on("data", (chunk: Buffer) => {
    stderr.text = (stderr.text + chunk.toString("utf8")).slice(-STDERR_KEPT_CHARS);
  });
  return transport;
}

function remoteTransport(def: ConnectorDefinition, authProvider: ConnectorOAuth): SSEClientTransport | StreamableHTTPClientTransport {
  if (!def.url || !URL.canParse(def.url)) throw new ConnectorError("other", `${def.url ?? "(none)"} is not a valid address.`);
  const options = { requestInit: { headers: def.headers }, authProvider };
  return def.transport === "sse" ? new SSEClientTransport(new URL(def.url), options) : new StreamableHTTPClientTransport(new URL(def.url), options);
}

function connectError(err: unknown, def: ConnectorDefinition, stderr: string): ConnectorError {
  if (err instanceof ConnectorError) return err;
  const status = err instanceof StreamableHTTPError || err instanceof SseError ? err.code : undefined;
  if (err instanceof SignInRequired || err instanceof UnauthorizedError || status === 401) {
    return new ConnectorError("auth", "");
  }
  if (err instanceof McpError && err.code === ErrorCode.RequestTimeout) {
    return new ConnectorError("timeout", withOutput(`The server did not answer within ${CONNECT_TIMEOUT_MS / 1000} seconds.`, stderr));
  }
  if ((err as NodeJS.ErrnoException).code === "ENOENT" && def.transport === "stdio") {
    return new ConnectorError("other", `Could not start ${def.command}: there is no such program. Check the command, or give its full path.`);
  }
  return new ConnectorError("other", withOutput(err instanceof Error ? err.message : String(err), stderr));
}

function withOutput(message: string, stderr: string): string {
  const tail = stderr.trim().split("\n").slice(-8).join("\n");
  return tail ? `${message}\n${tail}` : message;
}

function definitionKey(def: ConnectorDefinition): string {
  const { transport, command, args, url, env, headers, cwd } = def;
  return createHash("sha256").update(JSON.stringify([transport, command, args, url, env, headers, cwd])).digest("hex");
}

function toolInfo(tool: McpTool): ConnectorTool {
  return { name: tool.name, description: tool.description ?? tool.title ?? "", readOnly: tool.annotations?.readOnlyHint === true };
}

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

/** The text the model sees. Images and audio are named but not passed on. */
export function resultText(result: CallResult): string {
  if ("toolResult" in result) return JSON.stringify(result.toolResult, null, 2);
  const parts: string[] = [];
  for (const block of result.content) {
    if (block.type === "text") parts.push(block.text);
    else if (block.type === "image" || block.type === "audio") parts.push(`[${block.type} (${block.mimeType}) not shown]`);
    else if (block.type === "resource") parts.push("text" in block.resource ? block.resource.text : `[resource ${block.resource.uri}]`);
    else if (block.type === "resource_link") parts.push(`[resource ${block.uri}]`);
  }
  if (parts.length === 0 && result.structuredContent) parts.push(JSON.stringify(result.structuredContent, null, 2));
  const text = parts.join("\n") || "(no output)";
  if (result.isError) throw new ToolError(text);
  return text;
}

const toolSpecSchema = z.object({
  name: z.string(),
  connectorId: z.string(),
  connector: z.string(),
  tool: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  readOnly: z.boolean(),
});

/** A connector's tool as one session offers it to the model. */
export type ConnectorToolSpec = z.infer<typeof toolSpecSchema>;

/** Names are `mcp__<connector>__<tool>`, made unique against `taken`, which they are added to. */
export function connectorToolSpecs(def: { id: string; name: string }, tools: readonly McpTool[], taken: Set<string>): ConnectorToolSpec[] {
  return tools.map((tool) => {
    const name = uniqueName(`mcp__${slug(def.name)}__${slug(tool.name)}`, taken);
    taken.add(name);
    const { $schema: _ignored, ...inputSchema } = tool.inputSchema as Record<string, unknown>;
    const description = tool.description ?? tool.title ?? "";
    return {
      name,
      connectorId: def.id,
      connector: def.name,
      tool: tool.name,
      description: description.length > MAX_DESCRIPTION ? `${description.slice(0, MAX_DESCRIPTION - 1)}…` : description,
      inputSchema,
      readOnly: tool.annotations?.readOnlyHint === true,
    };
  });
}

function slug(text: string): string {
  return text.replace(/[^A-Za-z0-9_-]+/g, "_") || "_";
}

function uniqueName(base: string, taken: ReadonlySet<string>): string {
  const fit = (name: string, suffix = "") => {
    if (name.length + suffix.length <= MAX_TOOL_NAME) return name + suffix;
    const hash = createHash("sha1").update(name).digest("hex").slice(0, 8);
    return `${name.slice(0, MAX_TOOL_NAME - suffix.length - 9)}_${hash}${suffix}`;
  };
  let name = fit(base);
  for (let n = 2; taken.has(name); n++) name = fit(base, `_${n}`);
  return name;
}

/**
 * The tools a session offers stay the same for its whole life, across restarts, because
 * they are part of the cached prompt prefix. They are kept beside its transcript.
 */
const SNAPSHOT_FILE = "connector-tools.json";

export async function saveToolSnapshot(sessionDir: string, specs: readonly ConnectorToolSpec[]): Promise<void> {
  if (specs.length === 0) return;
  await writeFile(path.join(sessionDir, SNAPSHOT_FILE), `${JSON.stringify(specs, null, 2)}\n`);
}

export async function loadToolSnapshot(sessionDir: string): Promise<ConnectorToolSpec[]> {
  const text = await readFile(path.join(sessionDir, SNAPSHOT_FILE), "utf8").catch(() => null);
  if (text === null) return [];
  try {
    const parsed = z.array(toolSpecSchema).safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

const MAX_SUMMARY_CHARS = 300;

/** A session's tool for one connector tool; `call` runs it against the connector as it is now. */
export function connectorTool(
  spec: ConnectorToolSpec,
  call: (spec: ConnectorToolSpec, input: Record<string, unknown>, signal?: AbortSignal) => Promise<string>,
): Tool {
  const target = `${spec.connector} · ${spec.tool}`;
  return defineTool({
    name: spec.name,
    description: spec.description,
    schema: z.record(z.string(), z.unknown()),
    inputSchema: spec.inputSchema,
    access: (input) => {
      const args = JSON.stringify(input);
      const summary = `${target} ${args}`;
      return {
        kind: "connector",
        paths: [],
        summary: summary.length > MAX_SUMMARY_CHARS ? `${summary.slice(0, MAX_SUMMARY_CHARS)}…` : summary,
        target,
        ruleKey: `connector:${spec.connectorId}:${spec.tool}`,
        readOnly: spec.readOnly,
      };
    },
    run: (input, ctx) => call(spec, input, ctx.signal),
  });
}
