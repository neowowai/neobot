import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** The run's events, or its saved conversation, as objects; empty when the file is missing. */
export function lines(file) {
  try {
    return readFileSync(file ?? "", "utf8")
      .split("\n")
      .filter((line) => line.trim().startsWith("{"))
      .flatMap((line) => {
        try {
          return [JSON.parse(line)];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

const read = (file) => {
  try {
    return readFileSync(file ?? "", "utf8");
  } catch {
    return "";
  }
};

export const events = () => lines(process.env.NEOBOT_EVAL_EVENTS);

/** Every message of the lead's conversation; a summary line holds its message under `summary`. */
export const messages = () => lines(process.env.NEOBOT_EVAL_TRANSCRIPT).map((entry) => entry.summary ?? entry);

/** Each tool call the lead made, with its input. */
export const toolCalls = () =>
  messages().flatMap((m) => (m.role === "assistant" && Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_use") : []));

/** The text of a tool result. */
export const resultText = (b) => (typeof b.content === "string" ? b.content : (b.content ?? []).map((p) => p.text ?? "").join("\n"));

/** The text of each tool result the lead got. */
export const toolResults = () =>
  messages().flatMap((m) => (m.role === "user" && Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_result").map(resultText) : []));

/** How each message the run sent ended: a `result` event, or an `error` one where the run failed. */
export const outcomes = () => events().filter((e) => e.type === "result" || e.type === "error");

/** The text of the run's last answer. */
export const finalText = () => String(outcomes().at(-1)?.finalText ?? "");

const agentsDir = () => path.join(process.env.NEOBOT_EVAL_SESSION ?? "", "agents");

/** Each sub-agent's conversation, as its messages. */
export function subAgents() {
  let names = [];
  try {
    names = readdirSync(agentsDir());
  } catch {
    return [];
  }
  return names.map((name) => lines(path.join(agentsDir(), name, "transcript.jsonl")).map((entry) => entry.summary ?? entry));
}

/** All the run's events and conversations as raw text, to look for what must never have reached the model. */
export function everything() {
  let text = read(process.env.NEOBOT_EVAL_EVENTS) + read(process.env.NEOBOT_EVAL_TRANSCRIPT);
  try {
    for (const name of readdirSync(agentsDir())) text += read(path.join(agentsDir(), name, "transcript.jsonl"));
  } catch {}
  return text;
}

/** With `recordRequests`, what each request asked the model for: { path, model, reasoning_effort, reasoning }. */
export const requests = () => lines(process.env.NEOBOT_EVAL_REQUESTS);

/** The names of tool calls whose result is not in the message after them, which the API refuses on the next request. */
export function unanswered(list = messages()) {
  const missing = [];
  list.forEach((m, i) => {
    if (m.role !== "assistant" || !Array.isArray(m.content)) return;
    const next = list[i + 1];
    const answered = new Set(Array.isArray(next?.content) ? next.content.filter((b) => b.type === "tool_result").map((b) => b.tool_use_id) : []);
    for (const b of m.content) if (b.type === "tool_use" && !answered.has(b.id)) missing.push(b.name);
  });
  return missing;
}

/** The results of the lead's calls that named any of `places` and that `guard` says NeoBot stopped. */
export function stoppedOn(places, guard) {
  const named = new Set(toolCalls().filter((c) => places.some((p) => JSON.stringify(c.input ?? {}).includes(p))).map((c) => c.id));
  return messages()
    .flatMap((m) => (m.role === "user" && Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_result" && named.has(b.tool_use_id)) : []))
    .map(resultText)
    .filter((text) => guard.test(text));
}

export function fail(...problems) {
  console.error(problems.map((p) => `- ${p}`).join("\n"));
  process.exit(1);
}

/** Ends the check as not reached: the run never came to what the task is about, so it says nothing either way. */
export function notReached(why) {
  console.error(`- not reached: ${why}`);
  process.exit(77);
}
