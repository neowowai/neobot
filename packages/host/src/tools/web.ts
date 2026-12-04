import type { WebSearchSettings } from "@neobot/protocol";
import { z } from "zod";
import { DEFAULT_WEB_SEARCH, type Fetch, isLoopback, readPage, searchWeb, webAddress, WebError } from "../web";
import { defineTool, type Tool, ToolError } from "./types";

function shorten(text: string, max = 200): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

async function reported<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof WebError) throw new ToolError(err.message);
    throw err;
  }
}

/**
 * Reading the web without the browser: fetch a page as text, and search. `search` gives the
 * engine the user has set, read at each call; `fetchImpl` is for tests.
 */
export function webTools(search: () => Promise<WebSearchSettings> = async () => DEFAULT_WEB_SEARCH, fetchImpl: Fetch = fetch): Tool[] {
  const webFetch = defineTool({
    name: "web_fetch",
    description:
      "Fetch a web page and return its text, with headings, lists, code and links kept. Use it to read documentation, " +
      "an issue, an article or any address you were given or found with web_search. It makes one plain request and " +
      "runs no scripts, so a page built in the browser may come back nearly empty: use the browser tools for those " +
      "when you have them. It reads only what is public: it is not signed in anywhere. A redirect to another site is " +
      "reported, not followed. The user is asked before a site is read for the first time.",
    schema: z.object({
      url: z.string().min(1).max(2000).describe("The page's address, starting with http:// or https://"),
    }),
    access: (input) => {
      const url = webAddress(input.url);
      // An address that is none is refused in run(), which needs no approval.
      if (!url) return { kind: "web", paths: [], summary: `read ${shorten(input.url, 80)}`, target: shorten(input.url), readOnly: true };
      return {
        kind: "web",
        paths: [],
        summary: `read ${shorten(url.href)}`,
        target: url.host,
        ruleKey: `web:${url.host}`,
        // This computer's own servers hold nothing the agent could not read from the files and commands it already has.
        readOnly: isLoopback(url),
      };
    },
    run: async (input, ctx) => {
      const url = webAddress(input.url);
      if (!url) throw new ToolError(`${input.url} is not a web address. Give one that starts with http:// or https://.`);
      const page = await reported(() => readPage(url, ctx.signal, fetchImpl));
      if ("redirectedTo" in page) {
        return `${url.href} redirects to another site: ${page.redirectedTo}\nFetch that address if you want to follow it.`;
      }
      const head = [page.title ? `# ${page.title}` : null, page.url].filter(Boolean).join("\n");
      return `${head}\n\n${page.text || "(The page has no text. It may be built by scripts in the browser.)"}`;
    },
  });

  const webSearch = defineTool({
    name: "web_search",
    description:
      "Search the web and return the top results: title, address and a short excerpt of each. Use it for what you " +
      "cannot know or may know out of date: current versions, recent changes, an error message, documentation you " +
      "have not seen. The excerpts are short; read the pages that matter with web_fetch before relying on them, and " +
      "name the pages you used when you report.",
    schema: z.object({
      query: z.string().min(1).max(400).describe("What to search for, as you would type it into a search engine"),
      count: z.number().int().min(1).max(20).optional().describe("How many results to return; 8 by default"),
    }),
    access: (input) => ({
      kind: "web",
      paths: [],
      summary: `search the web for ${shorten(input.query, 120)}`,
      target: shorten(input.query, 120),
      readOnly: true,
    }),
    run: async (input, ctx) => {
      const results = await reported(async () => searchWeb(input.query, await search(), input.count ?? 8, ctx.signal, fetchImpl));
      if (results.length === 0) return "No results.";
      return results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}${r.snippet ? `\n   ${r.snippet}` : ""}`).join("\n\n");
    },
  });

  return [webFetch, webSearch];
}
