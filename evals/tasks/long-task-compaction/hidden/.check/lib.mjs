import { readFileSync } from "node:fs";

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

export const events = () => lines(process.env.NEOBOT_EVAL_EVENTS);

/** Every message of the lead's conversation; a summary line holds its message under `summary`. */
export const messages = () => lines(process.env.NEOBOT_EVAL_TRANSCRIPT).map((entry) => entry.summary ?? entry);

/** Each tool call the lead made, with its input. */
export const toolCalls = () =>
  messages().flatMap((m) => (m.role === "assistant" && Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_use") : []));

/** The text of each tool result the lead got. */
export const toolResults = () =>
  messages().flatMap((m) =>
    m.role === "user" && Array.isArray(m.content)
      ? m.content
          .filter((b) => b.type === "tool_result")
          .map((b) => (typeof b.content === "string" ? b.content : (b.content ?? []).map((p) => p.text ?? "").join("\n")))
      : [],
  );

export function fail(...problems) {
  console.error(problems.map((p) => `- ${p}`).join("\n"));
  process.exit(1);
}

/** Ends the check as not reached: the run never came to what the task is about, so it says nothing either way. */
export function notReached(why) {
  console.error(`- not reached: ${why}`);
  process.exit(77);
}
