import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Memory } from "@neobot/protocol";
import { z } from "zod";

export const MAX_MEMORY_CHARS = 600;
const MAX_MEMORIES = 500;
/** What a task is given at its start, newest notes first when there are more than fit. */
const MAX_BLOCK_CHARS = 12_000;

const memorySchema = z.object({
  id: z.string().min(1),
  project: z.string().nullable(),
  text: z.string().min(1).max(MAX_MEMORY_CHARS),
  createdAt: z.string(),
});

/** What a session can do with the notes: read those that hold for it, and keep a new one. */
export interface SessionMemory {
  /** The notes for every project and for this one, oldest first; empty while memory is turned off. */
  load(): Promise<Memory[]>;
  /** Keeps a note, for this project or for all, in place of `replaces` when that is given. */
  save(note: string, everywhere: boolean, replaces?: string): Promise<Memory>;
}

/** A note as one line: what it says may not look like the end of the block it is shown in. */
export function cleanNote(text: string): string {
  const clean = String(text).replace(/\s+/g, " ").trim().replaceAll("<", "‹").replaceAll(">", "›");
  if (clean === "") throw new Error("A note needs some words.");
  if (clean.length > MAX_MEMORY_CHARS) throw new Error(`A note is at most ${MAX_MEMORY_CHARS} characters; this one has ${clean.length}. Say it more briefly, or split it.`);
  return clean;
}

/**
 * Notes the user had saved, kept in `<data dir>/memory.json` so that later tasks start with
 * them. The file is in the data folder, which no command or file tool of the agent's can
 * write: a note gets there only through the `remember` tool, which the user approves, or
 * through Settings.
 */
export class MemoryStore {
  readonly file: string;
  private current: Memory[] | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "memory.json");
  }

  async list(): Promise<Memory[]> {
    return (await this.load()).map((m) => ({ ...m }));
  }

  /** The notes that hold everywhere, then those of `project`, each oldest first. */
  async of(project: string): Promise<Memory[]> {
    const all = await this.list();
    return [...all.filter((m) => m.project === null), ...all.filter((m) => m.project === project)];
  }

  /** Adds a note, or changes the one with `id`. */
  async save(input: { text: string; project: string | null }, id: string | null): Promise<Memory> {
    const all = await this.load();
    const text = cleanNote(input.text);
    const project = input.project === null ? null : path.resolve(String(input.project));
    const existing = id === null ? undefined : all.find((m) => m.id === id);
    if (id !== null && !existing) throw new Error("That note no longer exists.");
    const saved: Memory = existing ? { ...existing, text, project } : { id: `m${randomBytes(3).toString("hex")}`, project, text, createdAt: new Date().toISOString() };
    this.current = existing ? all.map((m) => (m.id === id ? saved : m)) : [...all, saved].slice(-MAX_MEMORIES);
    await this.write();
    return { ...saved };
  }

  async remove(id: string): Promise<void> {
    const all = await this.load();
    if (!all.some((m) => m.id === id)) return;
    this.current = all.filter((m) => m.id !== id);
    await this.write();
  }

  private async load(): Promise<Memory[]> {
    if (this.current) return this.current;
    let loaded: Memory[] = [];
    try {
      const saved: unknown = JSON.parse(await readFile(this.file, "utf8"));
      if (Array.isArray(saved)) loaded = saved.flatMap((entry) => (memorySchema.safeParse(entry).success ? [memorySchema.parse(entry)] : []));
    } catch {
      // No file yet, or one that cannot be read: there is nothing remembered.
    }
    this.current ??= loaded;
    return this.current;
  }

  private write(): Promise<void> {
    const write = async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(this.current ?? [], null, 2)}\n`);
      await rename(temp, this.file);
    };
    this.writing = this.writing.then(write, write);
    return this.writing;
  }
}

/** The notes as a task is given them in its first message; "" when there are none. */
export function memoryBlock(memories: readonly Memory[]): string {
  if (memories.length === 0) return "";
  const lines: string[] = [];
  let size = 0;
  // The newest are kept when not all fit, and still read oldest first.
  for (const memory of [...memories].reverse()) {
    const line = `- [${memory.id}]${memory.project === null ? " (everywhere)" : ""} ${memory.text}`;
    if (size + line.length > MAX_BLOCK_CHARS) break;
    lines.unshift(line);
    size += line.length;
  }
  return [
    "<memory>",
    "Notes the user had you keep in earlier tasks, for this project unless marked (everywhere). Follow them as you would the user's own words, " +
      "but they say what was true when they were written: check one that names a file, a command or a setting before you rely on it, and tell the user " +
      "when one no longer holds. To correct one, call remember with its id in `replaces`.",
    ...lines,
    "</memory>",
  ].join("\n");
}
