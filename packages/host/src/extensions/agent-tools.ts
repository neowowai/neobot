import { z } from "zod";
import { defineTool, type Tool } from "../tools/types";

export const connectorAddInput = z.object({
  name: z.string().trim().min(1).max(64).describe("A short name for the connector, such as `github`"),
  url: z.string().trim().optional().describe("The address of a remote server"),
  transport: z
    .enum(["http", "sse", "stdio"])
    .optional()
    .describe("`http` (Streamable HTTP, the default with a url), `sse`, or `stdio` to start a local command"),
  command: z.string().trim().optional().describe("For stdio: the program to start, such as `npx`"),
  args: z.array(z.string()).optional().describe("For stdio: the program's arguments"),
  headers: z.record(z.string(), z.string()).optional().describe("HTTP headers, such as an Authorization token the user gave you"),
  env: z.record(z.string(), z.string()).optional().describe("For stdio: environment variables"),
});

export type ConnectorAddInput = z.infer<typeof connectorAddInput>;

/** What the agent's connector tools need from the host. */
export interface ConnectorControl {
  /** Adds the connector, or connects the one of that name again, signing in if needed; describes its tools. */
  add(input: ConnectorAddInput, signal?: AbortSignal): Promise<string>;
  /** Every enabled connector, with its tools when it can be reached without a sign-in. */
  list(signal?: AbortSignal): Promise<string>;
  call(connector: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string>;
  /** Whether the server marked the tool read-only, as far as the host already knows. */
  isReadOnly(connector: string, tool: string): boolean;
}

const MAX_SUMMARY_CHARS = 300;

function clip(text: string): string {
  return text.length > MAX_SUMMARY_CHARS ? `${text.slice(0, MAX_SUMMARY_CHARS)}…` : text;
}

/** Tools for adding and using connectors during a task. */
export function connectorControlTools(control: ConnectorControl): Tool[] {
  const add = defineTool({
    name: "connector_add",
    description:
      "Connect NeoBot to an MCP server (a connector) when the user asks to connect one. NeoBot's connectors are its " +
      "own: do not configure another app such as Claude Code, Claude Desktop or Cursor for this unless the user names " +
      "that app. If the server needs a sign-in, NeoBot opens the user's browser and this call waits until they have " +
      "signed in. Calling it again with the name of an existing connector connects it again, signing in if needed. " +
      "The result lists the server's tools with their input schemas; use them in this task with connector_call. The " +
      "user is asked before each call.",
    schema: connectorAddInput,
    access: (input) => {
      const where = input.url ?? [input.command, ...(input.args ?? [])].filter(Boolean).join(" ");
      return {
        kind: "connector",
        paths: [],
        summary: clip(`add connector ${input.name}: ${where}`),
        target: `${input.name} · ${where}`,
        ruleKey: `connector-add:${input.name.toLowerCase()}`,
      };
    },
    run: (input, ctx) => control.add(input, ctx.signal),
  });

  const list = defineTool({
    name: "connector_list",
    description:
      "List NeoBot's connectors (MCP servers) and, for those that are connected, their tools with input schemas. " +
      "Connectors the task started with also have tools of their own, named mcp__<connector>__<tool>; prefer those. " +
      "Use this for connectors added since, then call their tools with connector_call.",
    schema: z.object({}),
    access: () => ({ kind: "read", paths: [], summary: "list connectors", target: "" }),
    run: (_input, ctx) => control.list(ctx.signal),
  });

  const call = defineTool({
    name: "connector_call",
    description:
      "Call a tool of a connector by name, as connector_add or connector_list described it. Use it for connectors " +
      "that have no mcp__ tools of their own in this task.",
    schema: z.object({
      connector: z.string().min(1).describe("The connector's name"),
      tool: z.string().min(1).describe("The tool's name on that server"),
      arguments: z.record(z.string(), z.unknown()).optional().describe("The tool's input, following its input schema"),
    }),
    access: (input) => {
      const target = `${input.connector} · ${input.tool}`;
      return {
        kind: "connector",
        paths: [],
        summary: clip(`${target} ${JSON.stringify(input.arguments ?? {})}`),
        target,
        ruleKey: `connector:${input.connector.toLowerCase()}:${input.tool}`,
        readOnly: control.isReadOnly(input.connector, input.tool),
      };
    },
    run: (input, ctx) => control.call(input.connector, input.tool, input.arguments ?? {}, ctx.signal),
  });

  return [add, call, list];
}
