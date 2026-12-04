import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PermissionPolicy } from "../src";
import { webTools } from "../src/tools/web";
import { htmlToText, isLoopback, parseDuckDuckGo, readPage, searchWeb, webAddress, WebError } from "../src/web";
import { Workspace } from "../src/workspace";
import { tempDir, toolContext } from "./helpers";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

/** A server on this computer; `hits` records the paths asked for. */
async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void) {
  const hits: string[] = [];
  const server = createServer((req, res) => {
    hits.push(req.url ?? "");
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits };
}

const PAGE = `<!doctype html><html><head><title>Fetch &amp; abort</title><style>p{color:red}</style><script>track()</script></head>
<body><nav><a href="/home">Home</a></nav>
<main><h1>Aborting a <em>fetch</em></h1>
<p>Pass an <code>AbortSignal</code>&nbsp;to <a href="/docs/fetch#options">fetch</a>, or see <a href="https://example.org/spec">the spec</a>.</p>
<ul><li>First</li><li>Second &mdash; done</li></ul>
<pre><code>const c = new AbortController();
fetch(url, { signal: c.signal });  // &lt;stop&gt;</code></pre>
<p>${"Long enough to count as the page's main content. ".repeat(12)}</p>
<a href="javascript:void(0)">Run</a><a href="#top">Top</a></main>
<footer>Copyright</footer></body></html>`;

describe("turning a page into text", () => {
  it("keeps headings, lists, code and links, makes links absolute, and drops scripts, styles and navigation", () => {
    const { title, text } = htmlToText(PAGE, new URL("https://site.test/a/b"));
    expect(title).toBe("Fetch & abort");
    expect(text.startsWith("# Aborting a fetch\n\nPass an AbortSignal to [fetch](https://site.test/docs/fetch#options), or see [the spec](https://example.org/spec).")).toBe(true);
    expect(text).toContain("- First\n- Second — done");
    expect(text).toContain("```\nconst c = new AbortController();\nfetch(url, { signal: c.signal });  // <stop>\n```");
    expect(text).toMatch(/Run\s*Top$/);
    for (const gone of ["track()", "color:red", "Home", "Copyright", "javascript:"]) expect(text).not.toContain(gone);
  });

  it("takes the title out of the text even when the page has no head element", () => {
    expect(htmlToText("<!doctype html><title>Order form</title>\n<body><h1>Order</h1></body>", new URL("https://x.test"))).toEqual({ title: "Order form", text: "# Order" });
  });

  it("keeps the whole body when the page marks no main part", () => {
    expect(htmlToText("<body><div>One<br>Two</div><table><tr><td>a</td><td>b</td></tr></table></body>", new URL("https://x.test")).text).toBe("One\nTwo\n\na | b |");
  });
});

describe("reading a page", () => {
  it("reads HTML as text and other text as it is, and refuses what is not text", async () => {
    const { base } = await serve((req, res) => {
      if (req.url === "/page") res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(PAGE);
      else if (req.url === "/data.json") res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}\n');
      else if (req.url === "/gbk") res.writeHead(200, { "content-type": "text/html" }).end(Buffer.from([0x3c, 0x6d, 0x65, 0x74, 0x61, 0x20, 0x63, 0x68, 0x61, 0x72, 0x73, 0x65, 0x74, 0x3d, 0x67, 0x62, 0x6b, 0x3e, 0xc4, 0xe3, 0xba, 0xc3]));
      else if (req.url === "/file.zip") res.writeHead(200, { "content-type": "application/zip" }).end("PK");
      else res.writeHead(404).end("nope");
    });
    expect(await readPage(new URL(`${base}/page`))).toMatchObject({ url: `${base}/page`, title: "Fetch & abort" });
    expect(await readPage(new URL(`${base}/data.json`))).toEqual({ url: `${base}/data.json`, title: "", text: '{"ok":true}' });
    expect(await readPage(new URL(`${base}/gbk`))).toMatchObject({ text: "你好" });
    await expect(readPage(new URL(`${base}/file.zip`))).rejects.toThrow(/is application\/zip, not a page of text/);
    await expect(readPage(new URL(`${base}/missing`))).rejects.toThrow(/answered 404/);
    await expect(readPage(new URL("http://127.0.0.1:9/"))).rejects.toBeInstanceOf(WebError);
  });

  it("follows a redirect within the site, and reports one that leaves it without going there", async () => {
    const other = await serve((_req, res) => res.writeHead(200, { "content-type": "text/plain" }).end("elsewhere"));
    const elsewhere = other.base.replace("127.0.0.1", "localhost");
    const { base } = await serve((req, res) => {
      if (req.url === "/old") res.writeHead(301, { location: "/new" }).end();
      else if (req.url === "/new") res.writeHead(200, { "content-type": "text/plain" }).end("moved here");
      else if (req.url === "/away") res.writeHead(302, { location: `${elsewhere}/landing` }).end();
      else res.writeHead(302, { location: "/loop" }).end();
    });
    expect(await readPage(new URL(`${base}/old`))).toEqual({ url: `${base}/new`, title: "", text: "moved here" });
    expect(await readPage(new URL(`${base}/away`))).toEqual({ redirectedTo: `${elsewhere}/landing` });
    expect(other.hits).toEqual([]);
    await expect(readPage(new URL(`${base}/loop`))).rejects.toThrow(/keeps redirecting/);
  });

  it("tells web addresses and this computer's own from the rest", () => {
    expect(webAddress(" https://example.com/a ")?.href).toBe("https://example.com/a");
    for (const not of ["file:///etc/passwd", "ftp://x", "example.com", "javascript:alert(1)", ""]) expect(webAddress(not)).toBeNull();
    for (const local of ["http://localhost:3000", "http://127.0.0.1", "http://[::1]:8080", "http://app.localhost"]) expect(isLoopback(new URL(local))).toBe(true);
    for (const remote of ["http://192.168.1.1", "http://localhost.evil.test", "http://127.0.0.1.evil.test", "https://example.com"]) expect(isLoopback(new URL(remote))).toBe(false);
  });
});

const DDG = `<div class="result results_links"><h2 class="result__title">
<a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fdeveloper.mozilla.org%2Fen%2DUS%2Fdocs%2FWeb%2FAPI%2FAbortSignal&amp;rut=3fd6">AbortSignal - Web APIs | <b>MDN</b></a></h2>
<a class="result__url" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fdeveloper.mozilla.org">developer.mozilla.org</a>
<a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">The <b>AbortSignal</b> interface represents a signal object &amp; more.</a></div>
<div class="result result--ad"><a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=shop.test&amp;u3=x">Buy signals</a>
<a class="result__snippet" href="https://duckduckgo.com/y.js?x">Sponsored.</a></div>
<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fnodejs.org%2Fapi%2Fglobals.html&amp;rut=9">Global objects | Node.js</a></div>`;

describe("searching the web", () => {
  it("reads DuckDuckGo's results, unwrapping their links and leaving advertisements out", () => {
    expect(parseDuckDuckGo(DDG)).toEqual([
      { title: "AbortSignal - Web APIs | MDN", url: "https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal", snippet: "The AbortSignal interface represents a signal object & more." },
      { title: "Global objects | Node.js", url: "https://nodejs.org/api/globals.html", snippet: "" },
    ]);
  });

  it("asks a SearXNG server for JSON, and says when none is set or it will not give any", async () => {
    const { base, hits } = await serve((req, res) => {
      if (req.url?.startsWith("/sx/search")) {
        res.writeHead(200, { "content-type": "application/json" }).end(
          JSON.stringify({ results: [{ title: "One", url: "https://one.test", content: "first" }, { title: "Bad", url: "not a url" }, { url: "https://two.test" }] }),
        );
      } else res.writeHead(403).end("forbidden");
    });
    expect(await searchWeb("abort fetch", { engine: "searxng", url: `${base}/sx` }, 8)).toEqual([
      { title: "One", url: "https://one.test", snippet: "first" },
      { title: "https://two.test", url: "https://two.test", snippet: "" },
    ]);
    expect(hits).toEqual(["/sx/search?q=abort+fetch&format=json"]);
    expect(await searchWeb("abort fetch", { engine: "searxng", url: `${base}/sx/` }, 1)).toHaveLength(1);
    await expect(searchWeb("x", { engine: "searxng", url: null }, 8)).rejects.toThrow(/no address for it is given/);
    await expect(searchWeb("x", { engine: "searxng", url: `${base}/closed` }, 8)).rejects.toThrow(/answered 403/);
  });

  it("says so when the engine answers a search with a check for robots", async () => {
    const blocked: typeof fetch = async () => new Response('<div class="anomaly-modal">Unfortunately, bots use DuckDuckGo too.</div>', { status: 202 });
    await expect(searchWeb("x", { engine: "duckduckgo", url: null }, 8, undefined, blocked)).rejects.toThrow(/did not answer this search/);
    const asked: string[] = [];
    const answered: typeof fetch = async (input) => {
      asked.push(String(input));
      return new Response(DDG, { status: 200, headers: { "content-type": "text/html" } });
    };
    expect(await searchWeb("abort fetch", { engine: "duckduckgo", url: null }, 1, undefined, answered)).toHaveLength(1);
    expect(asked).toEqual(["https://html.duckduckgo.com/html/?q=abort+fetch"]);
  });
});

describe("the web tools", () => {
  it("ask before a site is read for the first time, but not for this computer's own or for a search", async () => {
    const root = await tempDir();
    const [webFetch, webSearch] = webTools();
    const policy = new PermissionPolicy("accept-edits");
    const workspace = new Workspace(root);
    const remote = webFetch!.access({ url: "https://docs.example.com/guide?x=1" }, toolContext(root));
    expect(remote).toMatchObject({ kind: "web", target: "docs.example.com", ruleKey: "web:docs.example.com", readOnly: false, summary: "read https://docs.example.com/guide?x=1" });
    expect(await policy.needsApproval(remote, workspace)).toBe(true);
    policy.rememberAllow(remote);
    expect(await policy.needsApproval(webFetch!.access({ url: "https://docs.example.com/other" }, toolContext(root)), workspace)).toBe(false);
    expect(await policy.needsApproval(webFetch!.access({ url: "https://evil.example.com/" }, toolContext(root)), workspace)).toBe(true);
    expect(await policy.needsApproval(webFetch!.access({ url: "http://localhost:5173/" }, toolContext(root)), workspace)).toBe(false);
    expect(await policy.needsApproval(webSearch!.access({ query: "node fetch abort" }, toolContext(root)), workspace)).toBe(false);
  });

  it("return a page with its title and address, a redirect as a note, and results as a numbered list", async () => {
    const root = await tempDir();
    const { base } = await serve((req, res) => {
      if (req.url === "/page") res.writeHead(200, { "content-type": "text/html" }).end(PAGE);
      else if (req.url === "/away") res.writeHead(302, { location: "https://other.example/x" }).end();
      else if (req.url?.startsWith("/search")) res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [{ title: "One", url: "https://one.test", content: "first" }, { title: "Two", url: "https://two.test" }] }));
      else res.writeHead(200, { "content-type": "text/html" }).end("<html><body><script>render()</script></body></html>");
    });
    const [webFetch, webSearch] = webTools(async () => ({ engine: "searxng", url: base }));
    const ctx = toolContext(root);
    expect(await webFetch!.run({ url: `${base}/page` }, ctx)).toMatch(new RegExp(`^# Fetch & abort\\n${base}/page\\n\\n# Aborting a fetch`));
    expect(await webFetch!.run({ url: `${base}/away` }, ctx)).toBe(`${base}/away redirects to another site: https://other.example/x\nFetch that address if you want to follow it.`);
    expect(await webFetch!.run({ url: `${base}/app` }, ctx)).toContain("(The page has no text.");
    await expect(webFetch!.run({ url: "file:///etc/passwd" }, ctx)).rejects.toThrow(/is not a web address/);
    expect(await webSearch!.run({ query: "anything" }, ctx)).toBe("1. One\n   https://one.test\n   first\n\n2. Two\n   https://two.test");
  });
});
