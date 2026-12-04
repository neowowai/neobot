import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { SessionMatch, SessionSummary } from "@neobot/protocol";
import { z } from "zod";

const metaSchema = z.object({
  id: z.string(),
  title: z.string(),
  workspace: z.string(),
  /** Sessions saved before there were several providers are Anthropic ones. */
  provider: z.enum(["anthropic", "openai", "openai-compatible", "gateway"]).catch("anthropic"),
  model: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  archived: z.boolean().default(false),
  /** The mode the task was last in, so that it is in it again when reopened. */
  permissionMode: z.enum(["ask", "accept-edits", "bypass", "plan"]).optional(),
  /** The git worktree made for the task, where it works instead of in `workspace`. */
  worktree: z.object({ path: z.string(), branch: z.string(), gitDir: z.string(), commonDir: z.string() }).optional(),
  /** What the task has used so far. */
  spending: z
    .object({
      usage: z.object({ inputTokens: z.number(), outputTokens: z.number(), cacheReadTokens: z.number(), cacheWriteTokens: z.number() }),
      usd: z.number(),
      partial: z.boolean(),
    })
    .optional(),
});

/** `meta.json` beside a session's transcript: what a session list shows and what resuming needs. */
export type SessionMeta = z.infer<typeof metaSchema>;

export function sessionsDir(dataDir: string): string {
  return path.join(dataDir, "sessions");
}

export async function readSessionMeta(dataDir: string, id: string): Promise<SessionMeta | null> {
  if (!isSessionId(id)) return null;
  const text = await readFile(path.join(sessionsDir(dataDir), id, "meta.json"), "utf8").catch(() => null);
  if (text === null) return null;
  try {
    const parsed = metaSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeSessionMeta(sessionDir: string, meta: SessionMeta): Promise<void> {
  await mkdir(sessionDir, { recursive: true });
  const file = path.join(sessionDir, "meta.json");
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(meta, null, 2)}\n`);
  await rename(temp, file);
}

/** Saved sessions that have a message, newest first. */
export async function listSessions(dataDir: string): Promise<SessionSummary[]> {
  const names = await readdir(sessionsDir(dataDir)).catch(() => [] as string[]);
  const metas = await Promise.all(names.map((name) => readSessionMeta(dataDir, name)));
  return metas
    .filter((m): m is SessionMeta => m !== null && m.title !== "")
    .map(summaryOfMeta)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

const MAX_MATCHES = 30;
const EXCERPT_BEFORE = 40;
const EXCERPT_AFTER = 80;
/** Text blocks that are for the model, not something either side said. */
const NOT_SAID = /^<(environment|attachments|plan-mode|skills)>|^<command name=|<conversation-summary>/;

/** The words around the first place `needle` (lower case) is said in a saved conversation; null when it is not. */
async function excerptIn(file: string, needle: string): Promise<string | null> {
  const text = await readFile(file, "utf8").catch(() => "");
  // Most conversations do not match: only one that has the words somewhere is read as JSON. Text
  // with a quote, a backslash or a line break is written differently in the file, so it is not looked for this way.
  const anywhere = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  if (!/[\\"\n]/.test(needle) && !anywhere.test(text)) return null;
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    let entry: { summary?: unknown; role?: unknown; content?: unknown };
    try {
      entry = JSON.parse(line) as typeof entry;
    } catch {
      continue;
    }
    if (entry.summary !== undefined) continue;
    const blocks = typeof entry.content === "string" ? [{ type: "text", text: entry.content }] : Array.isArray(entry.content) ? entry.content : [];
    for (const block of blocks as { type?: unknown; text?: unknown }[]) {
      if (block.type !== "text" || typeof block.text !== "string" || NOT_SAID.test(block.text)) continue;
      const at = block.text.toLowerCase().indexOf(needle);
      if (at === -1) continue;
      const start = Math.max(0, at - EXCERPT_BEFORE);
      const end = Math.min(block.text.length, at + needle.length + EXCERPT_AFTER);
      const words = block.text.slice(start, end).replace(/\s+/g, " ").trim();
      return `${start > 0 ? "…" : ""}${words}${end < block.text.length ? "…" : ""}`;
    }
  }
  return null;
}

/** Tasks whose title or conversation contains `query`: title matches first, each group newest first. */
export async function searchSessions(dataDir: string, query: string): Promise<SessionMatch[]> {
  const needle = String(query).trim().toLowerCase();
  if (needle.length < 2) return [];
  const sessions = await listSessions(dataDir);
  const inTitle: SessionMatch[] = [];
  const inText: SessionMatch[] = [];
  for (const session of sessions) {
    if (inTitle.length + inText.length >= MAX_MATCHES) break;
    if (session.title.toLowerCase().includes(needle)) {
      inTitle.push({ session, excerpt: null });
      continue;
    }
    const excerpt = await excerptIn(path.join(sessionsDir(dataDir), session.id, "transcript.jsonl"), needle);
    if (excerpt !== null) inText.push({ session, excerpt });
  }
  return [...inTitle, ...inText];
}

export function summaryOfMeta({ id, title, workspace, createdAt, updatedAt, archived, worktree }: SessionMeta): SessionSummary {
  return {
    id,
    title,
    workspace,
    createdAt,
    updatedAt,
    ...(archived ? { archived } : {}),
    ...(worktree ? { worktree: { path: worktree.path, branch: worktree.branch } } : {}),
  };
}

/** A title as a person typed it: one line, not empty, not endless. */
export function cleanTitle(title: string): string {
  const clean = String(title).replace(/\s+/g, " ").trim().slice(0, 200);
  if (clean === "") throw new Error("Give the task a name.");
  return clean;
}

/** Session ids become directory names, so only accept the shape this host generates. */
export function isSessionId(id: string): boolean {
  return /^[A-Za-z0-9-]{8,64}$/.test(id);
}

export function titleFrom(prompt: string): string {
  const line = prompt.trim().split("\n")[0]?.trim() ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}
