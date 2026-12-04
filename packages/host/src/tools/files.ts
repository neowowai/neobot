import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { defineTool, ToolError, type ToolContext } from "./types";

const DEFAULT_READ_LINES = 2000;
const MAX_LINE_CHARS = 2000;
const SNIPPET_RADIUS = 3;

export const readFileTool = defineTool({
  name: "read_file",
  description:
    "Read a text file and return its lines numbered like `cat -n`. Read a file before editing or overwriting it. " +
    "Reads up to 2000 lines; for longer files pass `offset` (1-based line to start at) and `limit`. " +
    "Read several files at once by calling this tool multiple times in one turn.",
  schema: z.object({
    path: z.string().min(1).describe("File path, relative to the workspace or absolute"),
    offset: z.number().int().min(1).optional().describe("Line number to start reading from"),
    limit: z.number().int().min(1).optional().describe("Maximum number of lines to read"),
  }),
  access: (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path);
    const target = ctx.workspace.display(abs);
    return { kind: "read", paths: [abs], summary: `read ${target}`, target };
  },
  run: async (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path);
    const display = ctx.workspace.display(abs);
    const info = await stat(abs).catch(() => {
      throw new ToolError(`${display} does not exist.`);
    });
    if (info.isDirectory()) throw new ToolError(`${display} is a directory; use glob to list its files.`);
    const buffer = await readFile(abs);
    if (buffer.subarray(0, 8000).includes(0)) throw new ToolError(`${display} looks like a binary file.`);
    ctx.readFiles.set(abs, info.mtimeMs);

    const lines = splitLines(buffer.toString("utf8"));
    if (lines.length === 0) return `${display} is empty.`;
    const start = (input.offset ?? 1) - 1;
    if (start >= lines.length) throw new ToolError(`${display} has only ${lines.length} lines.`);
    const end = Math.min(lines.length, start + (input.limit ?? DEFAULT_READ_LINES));
    const body = numberLines(lines.slice(start, end), start + 1);
    const remaining = lines.length - end;
    return remaining > 0
      ? `${body}\n[${remaining} more lines; read again with offset=${end + 1}]`
      : body;
  },
});

export const writeFileTool = defineTool({
  name: "write_file",
  description:
    "Create a file or replace a whole file. Prefer edit_file for changes to an existing file. " +
    "An existing file must be read first. Parent directories are created as needed.",
  schema: z.object({
    path: z.string().min(1).describe("File path, relative to the workspace or absolute"),
    content: z.string().describe("The complete new file contents"),
  }),
  access: (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path);
    const target = ctx.workspace.display(abs);
    return { kind: "edit", paths: [abs], summary: `write ${target}`, target };
  },
  run: async (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path);
    const display = ctx.workspace.display(abs);
    const exists = await stat(abs).then(
      (s) => {
        if (s.isDirectory()) throw new ToolError(`${display} is a directory.`);
        return true;
      },
      () => false,
    );
    if (exists) await requireFreshRead(abs, display, ctx);
    await ctx.checkpoints.snapshot(abs);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, input.content);
    ctx.readFiles.set(abs, (await stat(abs)).mtimeMs);
    return `${exists ? "Updated" : "Created"} ${display} (${splitLines(input.content).length} lines).`;
  },
});

export const editFileTool = defineTool({
  name: "edit_file",
  description:
    "Replace an exact string in a file. `old_string` must match the file byte for byte, including indentation, " +
    "and must be unique in the file unless `replace_all` is true; include enough surrounding lines to make it unique. " +
    "Read the file first. Copy text from read_file output without the line-number prefix.",
  schema: z.object({
    path: z.string().min(1).describe("File path, relative to the workspace or absolute"),
    old_string: z.string().min(1).describe("Exact text to replace"),
    new_string: z.string().describe("Replacement text"),
    replace_all: z.boolean().optional().describe("Replace every occurrence instead of exactly one"),
  }),
  access: (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path);
    const target = ctx.workspace.display(abs);
    return { kind: "edit", paths: [abs], summary: `edit ${target}`, target };
  },
  run: async (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path);
    const display = ctx.workspace.display(abs);
    if (input.old_string === input.new_string) throw new ToolError("old_string and new_string are identical.");
    await requireFreshRead(abs, display, ctx);
    const original = await readFile(abs, "utf8");
    const count = original.split(input.old_string).length - 1;
    if (count === 0) {
      throw new ToolError(
        `old_string was not found in ${display}. Read the file again and copy the exact text, including whitespace.`,
      );
    }
    if (count > 1 && !input.replace_all) {
      throw new ToolError(
        `old_string appears ${count} times in ${display}. Add surrounding lines to make it unique, or set replace_all.`,
      );
    }
    const firstIndex = original.indexOf(input.old_string);
    const updated = input.replace_all
      ? original.split(input.old_string).join(input.new_string)
      : original.slice(0, firstIndex) + input.new_string + original.slice(firstIndex + input.old_string.length);

    await ctx.checkpoints.snapshot(abs);
    await writeFile(abs, updated);
    ctx.readFiles.set(abs, (await stat(abs)).mtimeMs);

    const lines = splitLines(updated);
    const changedLine = original.slice(0, firstIndex).split("\n").length - 1;
    const newLineCount = input.new_string.split("\n").length;
    const from = Math.max(0, changedLine - SNIPPET_RADIUS);
    const to = Math.min(lines.length, changedLine + newLineCount + SNIPPET_RADIUS);
    const replacements = input.replace_all ? count : 1;
    return (
      `Edited ${display} (${replacements} replacement${replacements === 1 ? "" : "s"}). ` +
      `Lines ${from + 1}-${to} now read:\n${numberLines(lines.slice(from, to), from + 1)}`
    );
  },
});

async function requireFreshRead(abs: string, display: string, ctx: ToolContext): Promise<void> {
  const info = await stat(abs).catch(() => {
    throw new ToolError(`${display} does not exist.`);
  });
  const seen = ctx.readFiles.get(abs);
  if (seen === undefined) throw new ToolError(`Read ${display} with read_file before changing it.`);
  if (info.mtimeMs !== seen) throw new ToolError(`${display} changed since you last read it. Read it again.`);
}

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

function numberLines(lines: string[], firstLineNumber: number): string {
  return lines
    .map((line, i) => {
      const shown = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}… [line truncated]` : line;
      return `${String(firstLineNumber + i).padStart(6)}\t${shown}`;
    })
    .join("\n");
}
