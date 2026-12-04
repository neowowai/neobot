import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

interface Checkpoint {
  label: string;
  /** File contents before the first change in this checkpoint; `null` = the file did not exist. */
  originals: Map<string, Buffer | null>;
}

/**
 * Snapshots files before the agent changes them, one checkpoint per user
 * message, so a whole turn can be undone. Changes made through shell commands
 * are not tracked.
 */
export class CheckpointStore {
  private readonly checkpoints: Checkpoint[] = [];

  begin(label: string): void {
    this.checkpoints.push({ label, originals: new Map() });
  }

  async snapshot(abs: string): Promise<void> {
    const current = this.checkpoints.at(-1);
    if (!current || current.originals.has(abs)) return;
    current.originals.set(abs, await readFile(abs).catch(() => null));
  }

  /** Each file's content before the agent first changed it, across the checkpoints still kept. */
  originals(): Map<string, Buffer | null> {
    const result = new Map<string, Buffer | null>();
    for (const checkpoint of this.checkpoints) {
      for (const [abs, original] of checkpoint.originals) if (!result.has(abs)) result.set(abs, original);
    }
    return result;
  }

  /** Restores the files changed since the most recent checkpoint that changed any, and drops it. */
  async undoLast(): Promise<{ label: string; files: string[] } | null> {
    for (;;) {
      const checkpoint = this.checkpoints.pop();
      if (!checkpoint) return null;
      if (checkpoint.originals.size === 0) continue;
      for (const [abs, original] of checkpoint.originals) {
        if (original === null) {
          await rm(abs, { force: true });
        } else {
          await mkdir(path.dirname(abs), { recursive: true });
          await writeFile(abs, original);
        }
      }
      return { label: checkpoint.label, files: [...checkpoint.originals.keys()] };
    }
  }
}
