import type { WebSearchSettings } from "@neobot/protocol";

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

/** A page as text, or where it sent us when that is another site. */
export type WebPage = { url: string; title: string; text: string } | { redirectedTo: string };

/** A failure to tell the model about, such as a page that is not text. */
export class WebError extends Error {}

const MAX_BYTES = 5_000_000;
const TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;
// Many sites, DuckDuckGo's result page among them, answer a client that does not name a browser with a block page.
const HEADERS = {
  "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5",
  "accept-language": "en-US,en;q=0.9",
};

export const DEFAULT_WEB_SEARCH: WebSearchSettings = { engine: "duckduckgo", url: null };
const DUCKDUCKGO = "https://html.duckduckgo.com/html/";

export type Fetch = typeof fetch;

/** An http or https address; null for anything else. */
export function webAddress(value: string): URL | null {
  const url = URL.canParse(value.trim()) ? new URL(value.trim()) : null;
  return url && (url.protocol === "http:" || url.protocol === "https:") ? url : null;
}

/** This computer itself, by any of its loopback names. */
export function isLoopback(url: URL): boolean {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127(\.\d{1,3}){3}$/.test(host);
}

const site = (url: URL) => url.hostname.replace(/^www\./, "");

/**
 * Reads a page as text. A redirect is followed within the site it started on; one that leads
 * to another site is reported instead, since what was approved was the first.
 */
export async function readPage(address: URL, signal?: AbortSignal, fetchImpl: Fetch = fetch): Promise<WebPage> {
  let url = address;
  for (let hop = 0; ; hop++) {
    const response = await get(url, signal, fetchImpl);
    const location = response.status >= 300 && response.status < 400 ? response.headers.get("location") : null;
    if (location) {
      await response.body?.cancel();
      const next = URL.canParse(location, url) ? new URL(location, url) : null;
      if (!next || !webAddress(next.href)) throw new WebError(`${url.href} redirects to an address that is not a web page.`);
      if (site(next) !== site(address)) return { redirectedTo: next.href };
      if (hop >= MAX_REDIRECTS) throw new WebError(`${address.href} keeps redirecting.`);
      url = next;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new WebError(`${url.href} answered ${response.status} ${response.statusText}`.trim() + ".");
    }
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    const kind = type.split(";")[0]?.trim() ?? "";
    const textual = kind === "" || kind.startsWith("text/") || /(json|xml|javascript|x-www-form-urlencoded)$/.test(kind);
    if (!textual) {
      await response.body?.cancel();
      throw new WebError(`${url.href} is ${kind}, not a page of text. Download it with a command if the task needs the file.`);
    }
    const bytes = await body(response);
    const source = decode(bytes, type);
    if (kind === "text/html" || kind === "application/xhtml+xml" || (kind === "" && /<html[\s>]/i.test(source))) {
      return { url: url.href, ...htmlToText(source, url) };
    }
    return { url: url.href, title: "", text: source.trim() };
  }
}

async function get(url: URL, signal: AbortSignal | undefined, fetchImpl: Fetch): Promise<Response> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  try {
    return await fetchImpl(url, { redirect: "manual", headers: HEADERS, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (err) {
    if (signal?.aborted) throw err;
    if (timeout.aborted) throw new WebError(`${url.href} did not answer within ${TIMEOUT_MS / 1000} seconds.`);
    const cause = (err as { cause?: { code?: string; message?: string } }).cause;
    throw new WebError(`${url.href} could not be reached: ${cause?.code ?? cause?.message ?? (err as Error).message}.`);
  }
}

async function body(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
    if (size >= MAX_BYTES) {
      await reader.cancel();
      break;
    }
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES);
}

/** Text in the charset the server or the page names; many Chinese sites still serve GBK. */
function decode(bytes: Uint8Array, contentType: string): string {
  const head = Buffer.from(bytes.subarray(0, 2048)).toString("latin1");
  const named = /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(named).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", middot: "·", hellip: "…", mdash: "—", ndash: "–",
  copy: "©", reg: "®", trade: "™", laquo: "«", raquo: "»", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", bull: "•",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1]?.toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const stripTags = (html: string) => decodeEntities(html.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();

/**
 * A page's text the way a reader would retype it: headings, lists, code and links kept, the
 * markup, scripts and styles gone. Links are made absolute. When the page marks its main
 * content, the navigation around it is left out.
 */
export function htmlToText(html: string, base: URL): { title: string; text: string } {
  const title = stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  let page = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|svg|template|iframe|head|title)\b[\s\S]*?<\/\1\s*>/gi, " ");
  const main = /<(main|article)\b[^>]*>([\s\S]*)<\/\1\s*>/i.exec(page)?.[2];
  if (main && stripTags(main).length > 400) page = main;

  const blocks: string[] = [];
  const keep = (text: string) => `\u0000${blocks.push(text) - 1}\u0000`;
  page = page.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_m, code: string) =>
    keep(`\n\n\`\`\`\n${decodeEntities(code.replace(/<[^>]*>/g, "")).replace(/^\n+|\s+$/g, "")}\n\`\`\`\n\n`),
  );
  page = page.replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, a, b, c, inner: string) => {
    const label = stripTags(inner);
    const href = decodeEntities(String(a ?? b ?? c ?? "")).trim();
    if (label === "") return " ";
    if (href === "" || href.startsWith("#") || /^(javascript|mailto|tel):/i.test(href) || !URL.canParse(href, base)) return label;
    return keep(`[${label}](${new URL(href, base).href})`);
  });
  page = page
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (_m, level: string, inner: string) => `\n\n${"#".repeat(Number(level))} ${inner.replace(/\s+/g, " ")}\n\n`)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<\/(td|th)\s*>/gi, " | ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/?(p|div|section|article|header|footer|aside|nav|ul|ol|table|tr|blockquote|figure|form|dl|dt|dd|hr|h[1-6])\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]*>/g, "");
  const text = decodeEntities(page)
    .split("\n")
    .map((line) => line.replace(/[ \t\r\f\v]+/g, " ").trim())
    .join("\n")
    .replace(/\u0000(\d+)\u0000/g, (_m, index: string) => blocks[Number(index)] ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}

/** DuckDuckGo's script-free result page: each result is a `result__a` link, followed by its `result__snippet`. */
export function parseDuckDuckGo(html: string): WebResult[] {
  const results: WebResult[] = [];
  for (const [, attributes = "", inner = ""] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi)) {
    if (/\bresult__snippet\b/.test(attributes)) {
      const last = results.at(-1);
      if (last && last.snippet === "") last.snippet = stripTags(inner);
      continue;
    }
    if (!/\bresult__a\b/.test(attributes)) continue;
    const href = decodeEntities(/\bhref\s*=\s*"([^"]*)"/i.exec(attributes)?.[1] ?? "");
    const link = URL.canParse(href, DUCKDUCKGO) ? new URL(href, DUCKDUCKGO) : null;
    // A result links through duckduckgo.com/l/ with the page in `uddg`; an advertisement goes elsewhere.
    const target = link?.pathname === "/l/" ? link.searchParams.get("uddg") : link?.hostname.endsWith("duckduckgo.com") ? null : link?.href;
    if (target && webAddress(target)) results.push({ title: stripTags(inner), url: target, snippet: "" });
  }
  return results;
}

/** Searches with the engine the user set. */
export async function searchWeb(
  query: string,
  settings: WebSearchSettings,
  count: number,
  signal?: AbortSignal,
  fetchImpl: Fetch = fetch,
): Promise<WebResult[]> {
  if (settings.engine === "searxng") {
    const base = settings.url ? webAddress(settings.url) : null;
    if (!base) throw new WebError("Web search is set to SearXNG, but no address for it is given in Settings.");
    const url = new URL("search", base.href.endsWith("/") ? base.href : `${base.href}/`);
    url.searchParams.set("q", query);
    url.searchParams.set("format", "json");
    const response = await get(url, signal, fetchImpl);
    if (!response.ok) {
      throw new WebError(`The SearXNG server answered ${response.status}. It has to allow the JSON format (search.formats in its settings).`);
    }
    const data = (await response.json().catch(() => null)) as { results?: { title?: unknown; url?: unknown; content?: unknown }[] } | null;
    return (data?.results ?? [])
      .flatMap((r) => (typeof r.url === "string" && webAddress(r.url) ? [{ title: String(r.title ?? r.url), url: r.url, snippet: String(r.content ?? "") }] : []))
      .slice(0, count);
  }
  const url = new URL(DUCKDUCKGO);
  url.searchParams.set("q", query);
  const response = await get(url, signal, fetchImpl);
  const html = decode(await body(response), response.headers.get("content-type") ?? "");
  const results = parseDuckDuckGo(html);
  if (results.length === 0 && (!response.ok || /anomaly|captcha|challenge/i.test(html))) {
    throw new WebError("The search engine did not answer this search (it may be limiting automated requests). Try again later, or read a page you already know with web_fetch.");
  }
  return results.slice(0, count);
}
