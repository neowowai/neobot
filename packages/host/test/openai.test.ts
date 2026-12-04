import type { AgentEvent } from "@neobot/protocol";
import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { AgentSession, type ModelTurnRequest, normalizeOpenAIBaseURL, OpenAIChatModel, OpenAIResponsesModel } from "../src";
import { ModelResponseError, retryStream } from "../src/model/errors";
import { tempDir } from "./helpers";

interface SentRequest {
  url: string;
  body: Record<string, unknown>;
}

/** An OpenAI client whose HTTP calls go to canned SSE replies in this process; nothing leaves the machine. */
function fakeClient(replies: string[], sent: SentRequest[]): OpenAI {
  return new OpenAI({
    apiKey: "placeholder",
    baseURL: "http://fake.invalid/v1",
    maxRetries: 0,
    fetch: async (url, init) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      const reply = replies.shift();
      if (reply === undefined) throw new Error("no canned reply left");
      return new Response(reply, { headers: { "content-type": "text/event-stream" } });
    },
  });
}

function chatStream(chunks: unknown[]): string {
  return `${chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("")}data: [DONE]\n\n`;
}

function chunk(delta: unknown, finish: string | null = null, usage: unknown = undefined) {
  return {
    id: "c1",
    object: "chat.completion.chunk",
    created: 1,
    model: "gw-model",
    choices: delta === null ? [] : [{ index: 0, delta, finish_reason: finish }],
    ...(usage ? { usage } : {}),
  };
}

function responsesStream(events: { type: string }[]): string {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function response(output: unknown[], usage = { input_tokens: 100, output_tokens: 20, cached_tokens: 60 }) {
  return {
    id: "resp_1",
    object: "response",
    status: "completed",
    output,
    usage: {
      input_tokens: usage.input_tokens,
      input_tokens_details: { cached_tokens: usage.cached_tokens },
      output_tokens: usage.output_tokens,
      output_tokens_details: { reasoning_tokens: 5 },
      total_tokens: usage.input_tokens + usage.output_tokens,
    },
  };
}

async function runSession(model: OpenAIChatModel | OpenAIResponsesModel) {
  const events: AgentEvent[] = [];
  const session = await AgentSession.create({
    model,
    workspace: await tempDir(),
    dataDir: await tempDir("neobot-home-"),
    onEvent: (e) => events.push(e),
  });
  const result = await session.send("What is here?");
  return { session, result, events };
}

describe("OpenAIChatModel", () => {
  it("streams text and split tool-call arguments, and sends the history back in Chat Completions form", async () => {
    const sent: SentRequest[] = [];
    const client = fakeClient(
      [
        chatStream([
          chunk({ role: "assistant", reasoning_content: "Checking the folder." }),
          chunk({ content: "Let me look." }),
          chunk({ tool_calls: [{ index: 0, id: "call_ls", type: "function", function: { name: "bash", arguments: '{"comm' } }] }),
          chunk({ tool_calls: [{ index: 0, function: { arguments: 'and": "ls"}' } }] }),
          chunk({}, "tool_calls"),
          chunk(null, null, { prompt_tokens: 50, completion_tokens: 9, prompt_tokens_details: { cached_tokens: 20 } }),
        ]),
        chatStream([chunk({ content: "Nothing yet." }), chunk({}, "stop")]),
      ],
      sent,
    );

    const { result, events } = await runSession(new OpenAIChatModel({ model: "gw-model", client }));

    expect(result).toMatchObject({ stopReason: "end_turn", finalText: "Nothing yet.", turns: 2 });
    expect(events).toContainEqual({ type: "progress_delta", text: "Checking the folder." });
    expect(events).toContainEqual(expect.objectContaining({ type: "tool_start", name: "bash", summary: "ls" }));
    expect(events).toContainEqual({ type: "turn_end", usage: { inputTokens: 30, outputTokens: 9, cacheReadTokens: 20, cacheWriteTokens: 0 }, contextTokens: 59 });

    expect(sent[0]?.url).toBe("http://fake.invalid/v1/chat/completions");
    expect(sent[0]?.body).toMatchObject({
      model: "gw-model",
      stream: true,
      stream_options: { include_usage: true },
      reasoning_effort: "high",
    });
    expect(sent[0]?.body.tools).toContainEqual(
      expect.objectContaining({ type: "function", function: expect.objectContaining({ name: "bash" }) }),
    );
    const messages = sent[1]?.body.messages as { role: string; content: unknown; tool_calls?: unknown }[];
    expect(messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
    expect(messages[2]).toEqual({
      role: "assistant",
      content: "Let me look.",
      tool_calls: [{ id: "call_ls", type: "function", function: { name: "bash", arguments: '{"command":"ls"}' } }],
    });
    expect(messages[3]).toMatchObject({ role: "tool", tool_call_id: "call_ls" });
  });

  it("maps a length cut-off to max_tokens and keeps unparseable arguments visible", async () => {
    const sent: SentRequest[] = [];
    const client = fakeClient(
      [
        chatStream([
          chunk({ tool_calls: [{ index: 0, id: "call_w", type: "function", function: { name: "write_file", arguments: '{"path": "a' } }] }),
          chunk({}, "length"),
        ]),
        chatStream([chunk({ content: "I'll split it." }), chunk({}, "stop")]),
      ],
      sent,
    );
    const { result } = await runSession(new OpenAIChatModel({ model: "gw-model", client }));
    expect(result.finalText).toBe("I'll split it.");
    const messages = sent[1]?.body.messages as { role: string; content: string }[];
    expect(messages.at(-1)).toMatchObject({ role: "tool", content: expect.stringMatching(/^Error: This tool call was cut off/) });
  });

  it("sends the chosen effort, and stops sending it once the service rejects it", async () => {
    const sent: SentRequest[] = [];
    const replies = [
      chatStream([chunk({ tool_calls: [{ index: 0, id: "call_ls", type: "function", function: { name: "bash", arguments: '{"command":"ls"}' } }] }), chunk({}, "tool_calls")]),
      chatStream([chunk({ content: "Done." }), chunk({}, "stop")]),
    ];
    const client = new OpenAI({
      apiKey: "placeholder",
      baseURL: "http://fake.invalid/v1",
      maxRetries: 0,
      fetch: async (url, init) => {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        sent.push({ url: String(url), body });
        if ("reasoning_effort" in body) {
          return Response.json({ error: { message: "Unrecognized request argument supplied: reasoning_effort" } }, { status: 400 });
        }
        return new Response(replies.shift(), { headers: { "content-type": "text/event-stream" } });
      },
    });
    const { result, events } = await runSession(new OpenAIChatModel({ model: "gw-model", effort: "low", client }));
    expect(result).toMatchObject({ stopReason: "end_turn", finalText: "Done.", turns: 2 });
    expect(sent.map((r) => r.body.reasoning_effort)).toEqual(["low", undefined, undefined]);
    expect(events.filter((e) => e.type === "notice")).toEqual([expect.objectContaining({ code: "reasoning_unsupported", detail: "gw-model" })]);
  });
});

describe("OpenAIResponsesModel", () => {
  it("keeps encrypted reasoning across turns and sends function calls and outputs as input items", async () => {
    const sent: SentRequest[] = [];
    const first = response([
      { type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "Look first." }], encrypted_content: "ENC1" },
      { type: "function_call", id: "fc_1", call_id: "call_1", name: "bash", arguments: '{"command":"ls"}', status: "completed" },
    ]);
    const second = response([
      { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Empty folder.", annotations: [] }] },
    ]);
    const client = fakeClient(
      [
        responsesStream([
          { type: "response.reasoning_summary_text.delta", delta: "Look first." } as { type: string },
          { type: "response.completed", response: first } as { type: string },
        ]),
        responsesStream([
          { type: "response.output_text.delta", delta: "Empty folder." } as { type: string },
          { type: "response.completed", response: second } as { type: string },
        ]),
      ],
      sent,
    );

    const { result, events, session } = await runSession(new OpenAIResponsesModel({ model: "gpt-x", effort: "max", client }));

    expect(result).toMatchObject({ stopReason: "end_turn", finalText: "Empty folder." });
    expect(events).toContainEqual({ type: "progress_delta", text: "Look first." });
    expect(events).toContainEqual({ type: "turn_end", usage: { inputTokens: 40, outputTokens: 20, cacheReadTokens: 60, cacheWriteTokens: 0 }, contextTokens: 120 });
    expect(sent[0]?.url).toBe("http://fake.invalid/v1/responses");
    expect(sent[0]?.body).toMatchObject({
      model: "gpt-x",
      store: false,
      stream: true,
      reasoning: { effort: "max", summary: "auto" },
      include: ["reasoning.encrypted_content"],
      prompt_cache_key: session.id,
    });
    expect(typeof sent[0]?.body.instructions).toBe("string");

    const input = sent[1]?.body.input as Record<string, unknown>[];
    expect(input.slice(1)).toEqual([
      { type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "Look first." }], encrypted_content: "ENC1" },
      { type: "function_call", call_id: "call_1", name: "bash", arguments: '{"command":"ls"}' },
      { type: "function_call_output", call_id: "call_1", output: expect.any(String) },
    ]);
    expect(session.items().map((i) => i.type)).toEqual(["user", "tool", "assistant"]);
  });

  it("drops reasoning settings for a model that rejects them", async () => {
    const sent: SentRequest[] = [];
    const final = response([
      { type: "message", id: "m", role: "assistant", status: "completed", content: [{ type: "output_text", text: "Hi.", annotations: [] }] },
    ]);
    let calls = 0;
    const client = new OpenAI({
      apiKey: "placeholder",
      baseURL: "http://fake.invalid/v1",
      maxRetries: 0,
      fetch: async (url, init) => {
        sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        if (calls++ === 0) {
          return Response.json(
            { error: { message: "Unsupported parameter: 'reasoning.effort' is not supported with this model.", type: "invalid_request_error" } },
            { status: 400 },
          );
        }
        return new Response(responsesStream([{ type: "response.completed", response: final } as { type: string }]), {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
    const { result, events } = await runSession(new OpenAIResponsesModel({ model: "gpt-old", client }));
    expect(result.finalText).toBe("Hi.");
    expect(sent[1]?.body).not.toHaveProperty("reasoning");
    expect(events).toContainEqual(expect.objectContaining({ type: "notice" }));
  });
});

describe("retryStream", () => {
  const unavailable = chatStream([{ error: { message: "Upstream service temporarily unavailable, please retry." } }]);
  const ok = chatStream([chunk({ content: "ok" }), chunk({}, "stop")]);

  function request(events: AgentEvent[]): ModelTurnRequest {
    return { system: "", tools: [], messages: [], onEvent: (e) => events.push(e) };
  }

  async function streamText(client: OpenAI): Promise<string> {
    const stream = await client.chat.completions.create({ model: "gw-model", messages: [], stream: true });
    let text = "";
    for await (const c of stream) text += c.choices[0]?.delta.content ?? "";
    return text;
  }

  it("retries an error the service sends inside a stream it already started", async () => {
    const sent: SentRequest[] = [];
    const client = fakeClient([unavailable, unavailable, ok], sent);
    const events: AgentEvent[] = [];
    expect(await retryStream(request(events), () => streamText(client), [0, 0])).toBe("ok");
    expect(sent).toHaveLength(3);
    expect(events.filter((e) => e.type === "notice")).toEqual([
      expect.objectContaining({ code: "stream_retry" }),
      expect.objectContaining({ code: "stream_retry" }),
    ]);
  });

  it("gives up after the last wait and reports the service's error", async () => {
    const sent: SentRequest[] = [];
    const client = fakeClient([unavailable, unavailable], sent);
    await expect(retryStream(request([]), () => streamText(client), [0])).rejects.toThrow(/temporarily unavailable/);
    expect(sent).toHaveLength(2);
  });

  it("does not retry an HTTP error status or a failure the model reported as final", async () => {
    let calls = 0;
    const client = new OpenAI({
      apiKey: "placeholder",
      baseURL: "http://fake.invalid/v1",
      maxRetries: 0,
      fetch: async () => {
        calls++;
        return Response.json({ error: { message: "Bad request." } }, { status: 400 });
      },
    });
    await expect(retryStream(request([]), () => streamText(client), [0, 0])).rejects.toBeInstanceOf(OpenAI.BadRequestError);
    expect(calls).toBe(1);

    calls = 0;
    const final = () => {
      calls++;
      return Promise.reject(new ModelResponseError("Invalid prompt."));
    };
    await expect(retryStream(request([]), final, [0, 0])).rejects.toThrow("Invalid prompt.");
    expect(calls).toBe(1);

    calls = 0;
    const serverError = () => (calls++ === 0 ? Promise.reject(new ModelResponseError("Server error.", true)) : Promise.resolve("ok"));
    expect(await retryStream(request([]), serverError, [0])).toBe("ok");
  });
});

describe("normalizeOpenAIBaseURL", () => {
  it("adds /v1 to a bare host and leaves explicit paths alone", () => {
    expect(normalizeOpenAIBaseURL("https://ai-api.example.com")).toBe("https://ai-api.example.com/v1");
    expect(normalizeOpenAIBaseURL("https://ai-api.example.com/v1")).toBe("https://ai-api.example.com/v1");
    expect(normalizeOpenAIBaseURL("https://dashscope.example.com/compatible-mode/v1")).toBe(
      "https://dashscope.example.com/compatible-mode/v1",
    );
    expect(normalizeOpenAIBaseURL(null)).toBeNull();
  });
});
