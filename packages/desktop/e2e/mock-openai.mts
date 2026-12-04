import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Step {
  reasoning?: string;
  text?: string;
  toolCall?: { id: string; name: string; arguments: unknown };
}

export interface RecordedRequest {
  method: string;
  path: string;
  authorization: string | undefined;
  body: unknown;
}

/** What a request ends with: the user's latest message, and the latest tool result if it came after. */
export interface Turn {
  userText: string;
  toolText: string;
}

const FORM_PAGE = `<!doctype html><title>Order form</title>
<body style="font-family:sans-serif;padding:24px">
<h1>Order</h1>
<form onsubmit="event.preventDefault(); out.textContent = 'Ordered ' + qty.value + ' × ' + item.value + ' for ' + who.value; document.title = 'Order placed'">
  <p><label>Name <input id="who" name="who"></label></p>
  <p><label>Item <select id="item"><option>Tea</option><option>Coffee</option></select></label></p>
  <p><label>Quantity <input id="qty" type="number" value="1"></label></p>
  <p><button type="submit">Place order</button></p>
</form>
<p id="out"></p>
<div style="cursor:pointer" onclick="alert('Call 555-0100')">Help</div>
</body>`;

/** A site other than this computer; the app is started with it resolving here, so a link to it has a page to load. */
export const OTHER_SITE = "shop.neobot-e2e.invalid";
/** Text that is only on the other site's page, to tell whether that page reached the model. */
export const CATALOG_TEXT = "Catalog CATALOG-E2E-7731: espresso beans, 12.50";

/**
 * A stand-in for an OpenAI-compatible service: lists one model and streams scripted Chat
 * Completions replies, choosing each from the tool result the request ends with. It also
 * serves pages for the built-in browser: a preview, an order form, a page with a link to
 * another site, and that site's page.
 */
export async function startMockOpenAI(options: { apiKey: string; model: string; reply: (lastToolCallId: string | null, turn: Turn) => Step }) {
  const requests: RecordedRequest[] = [];

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const body = req.method === "POST" ? JSON.parse(await readBody(req)) : null;
    const authorization = req.headers.authorization;
    requests.push({ method: req.method ?? "", path: url.pathname, authorization, body });

    if (req.method === "GET" && url.pathname === "/preview") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>Mock preview</title><h1 style='font-family:sans-serif'>Served by the mock service</h1>");
      return;
    }

    if (req.method === "GET" && url.pathname === "/links") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Links</title><a href="http://${OTHER_SITE}:${req.socket.localPort}/catalog">Supplier catalog</a>`);
      return;
    }

    if (req.method === "GET" && url.pathname === "/catalog") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><title>Catalog</title><p>${CATALOG_TEXT}</p>`);
      return;
    }

    if (req.method === "GET" && url.pathname === "/form") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(FORM_PAGE);
      return;
    }

    if (authorization !== `Bearer ${options.apiKey}`) {
      return json(res, 401, { error: { message: "Invalid token", type: "invalid_request_error" } });
    }
    if (req.method === "GET" && url.pathname === "/v1/models") {
      return json(res, 200, {
        object: "list",
        data: [
          { id: options.model, object: "model", created: 1_760_000_000, owned_by: "mock" },
          { id: `${options.model}-2`, object: "model", created: 1_759_000_000, owned_by: "mock" },
          { id: "mock-image-1", object: "model", created: 1_760_000_001, owned_by: "mock" },
        ],
      });
    }
    if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
      return stream(res, options.reply(lastToolCallId(body), lastTurn(body)));
    }
    json(res, 404, { error: { message: `No route ${url.pathname}` } });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

function json(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

const PICTURE_NOTE = "Picture returned by tool call";

function textOf(content: ChatContent | undefined): string {
  return typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n");
}

function lastToolCallId(body: unknown): string | null {
  const messages = (body as { messages?: { role: string; content: ChatContent; tool_call_id?: string }[] }).messages ?? [];
  const last = messages.at(-1);
  if (last?.role === "tool") return last.tool_call_id ?? null;
  // A tool's picture follows its result in a user message of its own.
  const before = messages.at(-2);
  const picture = last?.role === "user" && before?.role === "tool" && textOf(last.content).startsWith(PICTURE_NOTE);
  return picture ? (before.tool_call_id ?? null) : null;
}

type ChatContent = string | { type: string; text?: string }[] | null;

function lastTurn(body: unknown): Turn {
  const messages = (body as { messages?: { role: string; content: ChatContent }[] }).messages ?? [];
  const typed = messages.filter((m) => m.role === "user" && !textOf(m.content).startsWith(PICTURE_NOTE));
  return { userText: textOf(typed.at(-1)?.content), toolText: textOf(messages.findLast((m) => m.role === "tool")?.content) };
}

function stream(res: ServerResponse, step: Step): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const send = (delta: unknown, finish: string | null = null, usage?: unknown) =>
    res.write(
      `data: ${JSON.stringify({
        id: "chatcmpl-mock",
        object: "chat.completion.chunk",
        created: 1,
        model: "mock",
        choices: delta === null ? [] : [{ index: 0, delta, finish_reason: finish }],
        ...(usage ? { usage } : {}),
      })}\n\n`,
    );

  if (step.reasoning) send({ role: "assistant", reasoning_content: step.reasoning });
  for (const piece of step.text?.match(/[\s\S]{1,12}/g) ?? []) send({ content: piece });
  if (step.toolCall) {
    const args = JSON.stringify(step.toolCall.arguments);
    const half = Math.floor(args.length / 2);
    send({ tool_calls: [{ index: 0, id: step.toolCall.id, type: "function", function: { name: step.toolCall.name, arguments: args.slice(0, half) } }] });
    send({ tool_calls: [{ index: 0, function: { arguments: args.slice(half) } }] });
  }
  send({}, step.toolCall ? "tool_calls" : "stop");
  send(null, null, { prompt_tokens: 1200, completion_tokens: 80, prompt_tokens_details: { cached_tokens: 900 } });
  res.write("data: [DONE]\n\n");
  res.end();
}
