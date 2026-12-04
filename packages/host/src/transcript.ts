import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { Message } from "./model/types";

export interface SavedTranscript {
  /** Every message of the session, in order, summaries among them. */
  messages: Message[];
  /** Indexes of the messages that are summaries: the model is sent the last one and what follows it. */
  summaries: number[];
}

/**
 * One JSON line per message, so a crash loses at most the message being written. The file only
 * grows: summarizing the conversation adds the summary as a `{"summary": message}` line and
 * leaves what it summarizes in place, for the user to read and the agent to search.
 */
export class Transcript {
  readonly file: string;

  constructor(readonly sessionDir: string) {
    this.file = path.join(sessionDir, "transcript.jsonl");
  }

  async append(message: Message): Promise<void> {
    await this.write(message);
  }

  async appendSummary(message: Message): Promise<void> {
    await this.write({ summary: message });
  }

  async load(): Promise<SavedTranscript> {
    const text = await readFile(this.file, "utf8").catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return "";
      throw err;
    });
    const saved: SavedTranscript = { messages: [], summaries: [] };
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      const entry = JSON.parse(line) as Message | { summary: Message };
      if ("summary" in entry) {
        saved.summaries.push(saved.messages.length);
        saved.messages.push(entry.summary);
      } else {
        saved.messages.push(entry);
      }
    }
    return saved;
  }

  private async write(entry: unknown): Promise<void> {
    await mkdir(this.sessionDir, { recursive: true });
    await appendFile(this.file, `${JSON.stringify(entry)}\n`);
  }
}
