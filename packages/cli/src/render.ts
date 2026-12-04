import type { AgentEvent, Usage } from "@neobot/protocol";

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code: string) => (s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
export const dim = paint("2");
export const cyan = paint("36");
export const red = paint("31");
export const yellow = paint("33");
export const bold = paint("1");

/** Writes a session's events to a terminal stream, keeping tool lines on lines of their own. */
export class TerminalRenderer {
  private atLineStart = true;
  private mode: "text" | "progress" | "none" = "none";

  constructor(private readonly out: NodeJS.WriteStream = process.stdout) {}

  handle = (event: AgentEvent): void => {
    switch (event.type) {
      case "text_delta":
        this.switchTo("text");
        this.write(event.text);
        break;
      case "progress_delta":
        this.switchTo("progress");
        this.write(dim(event.text));
        break;
      case "tool_start":
        this.line(`${cyan("●")} ${bold(event.name)} ${event.summary}`);
        break;
      case "tool_end":
        if (event.isError) this.line(`  ${red("⎿")} ${red(firstLine(event.preview))}`);
        else this.line(`  ${dim("⎿")} ${dim(firstLine(event.preview))}`);
        break;
      case "notice":
        this.line(yellow(event.message));
        break;
      case "compaction_start":
        this.line(dim("Summarizing the conversation so far…"));
        break;
      case "compaction_end":
        if (event.summary !== null) this.line(dim("The earlier conversation was summarized; the task goes on from the summary."));
        break;
      case "turn_end":
        break;
    }
  };

  line(text: string): void {
    this.mode = "none";
    if (!this.atLineStart) this.write("\n");
    this.write(`${text}\n`);
  }

  private switchTo(mode: "text" | "progress"): void {
    if (this.mode !== mode && !this.atLineStart) this.write("\n");
    this.mode = mode;
  }

  private write(text: string): void {
    if (text === "") return;
    this.out.write(text);
    this.atLineStart = text.endsWith("\n");
  }
}

export function formatUsage(usage: Usage): string {
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
  return (
    `input ${k(usage.inputTokens)} · cache read ${k(usage.cacheReadTokens)} · ` +
    `cache write ${k(usage.cacheWriteTokens)} · output ${k(usage.outputTokens)}`
  );
}

function firstLine(text: string): string {
  const line = text.split("\n")[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
}
