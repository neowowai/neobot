import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const server = new McpServer({ name: "fixture", version: "1.0.0" });

server.registerTool(
  "echo",
  { description: "Repeats the text after GREETING.", inputSchema: { text: z.string() }, annotations: { readOnlyHint: true } },
  async ({ text }) => ({ content: [{ type: "text", text: `${process.env.GREETING ?? ""} ${text}`.trim() }] }),
);

server.registerTool("shout", { description: "Upper-cases the text.", inputSchema: { text: z.string() } }, async ({ text }) => ({
  content: [{ type: "text", text: text.toUpperCase() }],
}));

server.registerTool("fail", { description: "Always fails." }, async () => ({
  isError: true,
  content: [{ type: "text", text: "it broke" }],
}));

await server.connect(new StdioServerTransport());
