import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { CommandInfo } from "@neobot/protocol";
import { parseSkillFile } from "./extensions/skills";

const COMMAND_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const MAX_COMMAND_CHARS = 40_000;
const MAX_COMMANDS = 200;
const ARGUMENTS = "$ARGUMENTS";

export interface Command extends CommandInfo {
  /** What the command stands for, with `$ARGUMENTS` where what follows its name goes. */
  body: string;
}

function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * The commands a task can be sent: Markdown files in the project's `.neobot/commands` or
 * `.claude/commands`, then in `<data dir>/commands`; the file's name is the command's, and a
 * project's command shadows the user's of the same name.
 */
export async function findCommands(dataDir: string, workspace: string): Promise<Command[]> {
  const roots: { dir: string; source: Command["source"] }[] = [
    { dir: path.join(workspace, ".neobot", "commands"), source: "project" },
    { dir: path.join(workspace, ".claude", "commands"), source: "project" },
    { dir: path.join(dataDir, "commands"), source: "user" },
  ];
  const found = new Map<string, Command>();
  for (const { dir, source } of roots) {
    const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.toLowerCase().endsWith(".md")).sort();
    for (const file of names) {
      const name = file.slice(0, -3).toLowerCase();
      if (!COMMAND_NAME.test(name) || found.has(name) || found.size >= MAX_COMMANDS) continue;
      const text = await readFile(path.join(dir, file), "utf8").catch(() => null);
      if (text === null) continue;
      const { meta, body } = parseSkillFile(text);
      if (body === "") continue;
      const described = typeof meta.description === "string" ? meta.description : (body.split("\n").find((l) => l.trim() !== "") ?? "");
      const hint = meta["argument-hint"];
      found.set(name, {
        name,
        description: oneLine(described.replace(/^#+\s*/, ""), 160),
        argumentHint: typeof hint === "string" ? oneLine(hint, 80) : "",
        source,
        body: body.length > MAX_COMMAND_CHARS ? `${body.slice(0, MAX_COMMAND_CHARS)}\n[… truncated]` : body,
      });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * What the model is told when a message is a command: `/name` and whatever follows it, as the
 * first thing in the message. Null for any other message, a path such as `/usr/bin` among them.
 */
export function commandNote(commands: readonly Command[], prompt: string): string | null {
  const match = /^\/([A-Za-z0-9][\w-]*)(?:\s+([\s\S]*))?$/.exec(prompt.trim());
  const command = match && commands.find((c) => c.name === match[1]?.toLowerCase());
  if (!command) return null;
  const given = (match?.[2] ?? "").trim();
  const body = command.body.includes(ARGUMENTS) ? command.body.replaceAll(ARGUMENTS, given) : given === "" ? command.body : `${command.body}\n\n${given}`;
  return `<command name="${command.name}">\nThe user ran the command /${command.name}. This is what it stands for, to carry out now:\n\n${body}\n</command>`;
}

/** Whether a text block is what `commandNote` made: it is for the model, and not shown as something the user said. */
export function isCommandNote(text: string): boolean {
  return /^<command name="[a-z0-9_-]+">\n/.test(text) && text.endsWith("\n</command>");
}

export function commandInfo({ name, description, argumentHint, source }: Command): CommandInfo {
  return { name, description, argumentHint, source };
}
