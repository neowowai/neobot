import path from "node:path";
import { rgPath as bundledRgPath } from "@vscode/ripgrep";
import { z } from "zod";
import { runProcess } from "../process";
import { defineTool, ToolError, type ToolContext } from "./types";

/**
 * In a packaged Electron app the package sits inside app.asar, where a binary cannot be
 * spawned; electron-builder unpacks it to app.asar.unpacked next to it.
 */
const rgPath = bundledRgPath.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");

const MAX_GLOB_RESULTS = 500;
const DEFAULT_GREP_RESULTS = 200;
const SEARCH_TIMEOUT_MS = 30_000;

export const globTool = defineTool({
  name: "glob",
  description:
    "Find files by name pattern, e.g. `**/*.ts` or `src/**/test_*.py`. Respects .gitignore. " +
    "Use it to discover project structure before reading files.",
  schema: z.object({
    pattern: z.string().min(1).describe("Glob pattern matched against paths"),
    path: z.string().optional().describe("Directory to search in; defaults to the workspace root"),
  }),
  access: (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path ?? ".");
    const where = ctx.workspace.display(abs);
    const target = where === "." ? input.pattern : `${input.pattern} in ${where}`;
    return { kind: "read", paths: [abs], summary: `glob ${input.pattern} in ${where}`, target };
  },
  run: async (input, ctx) => {
    const target = searchTarget(input.path, ctx);
    const files = await ripgrep(["--files", "--sort", "path", ...target], ctx);
    const base = target[0];
    const matches = files.filter((file) => matchesPattern(base ? path.relative(base, file) : file, input.pattern));
    if (matches.length === 0) return "No files matched.";
    return limitLines(matches, MAX_GLOB_RESULTS);
  },
});

export const grepTool = defineTool({
  name: "grep",
  description:
    "Search file contents with a regular expression (ripgrep syntax). Respects .gitignore. " +
    "`mode`: `files` lists matching files (default), `content` shows matching lines with line numbers, " +
    "`count` shows matches per file. Narrow with `glob` (e.g. `*.ts`) or `path`.",
  schema: z.object({
    pattern: z.string().min(1).describe("Regular expression"),
    path: z.string().optional().describe("File or directory to search; defaults to the workspace root"),
    glob: z.string().optional().describe("Only search files matching this glob"),
    mode: z.enum(["files", "content", "count"]).optional(),
    ignore_case: z.boolean().optional(),
    context: z.number().int().min(0).max(10).optional().describe("Lines of context around each match (content mode)"),
    max_results: z.number().int().min(1).max(2000).optional().describe("Maximum lines to return; default 200"),
  }),
  access: (input, ctx) => {
    const abs = ctx.workspace.resolve(input.path ?? ".");
    const where = ctx.workspace.display(abs);
    const target = where === "." ? input.pattern : `${input.pattern} in ${where}`;
    return { kind: "read", paths: [abs], summary: `grep ${input.pattern} in ${where}`, target };
  },
  run: async (input, ctx) => {
    const mode = input.mode ?? "files";
    const args = ["--color", "never", "--max-columns", "500", "--max-columns-preview"];
    if (mode === "files") args.push("--files-with-matches", "--sort", "path");
    if (mode === "count") args.push("--count", "--sort", "path");
    if (mode === "content") args.push("--line-number", "--no-heading");
    if (mode === "content" && input.context) args.push("--context", String(input.context));
    if (input.ignore_case) args.push("--ignore-case");
    if (input.glob) args.push("--glob", input.glob);
    args.push("--regexp", input.pattern, ...searchTarget(input.path, ctx));
    const lines = await ripgrep(args, ctx);
    if (lines.length === 0) return "No matches.";
    return limitLines(lines, input.max_results ?? DEFAULT_GREP_RESULTS);
  },
});

const MAX_LISTED_FILES = 50_000;

/** Every file under `root` that .gitignore does not hide, as paths relative to it; empty when the listing fails. */
export async function listFiles(root: string, signal?: AbortSignal): Promise<string[]> {
  const result = await runProcess(rgPath, ["--no-require-git", "--files", "--hidden", "--glob", "!.git"], {
    cwd: root,
    timeoutMs: SEARCH_TIMEOUT_MS,
    signal,
  }).catch(() => null);
  if (!result || result.code !== 0) return [];
  return result.stdout.split("\n", MAX_LISTED_FILES + 1).filter((line) => line !== "").slice(0, MAX_LISTED_FILES);
}

/**
 * Filtering happens here rather than with ripgrep's --glob, which overrides .gitignore
 * and would list node_modules for `**\/*.ts`. A pattern without a slash matches the
 * file name at any depth, as in .gitignore.
 */
function matchesPattern(file: string, pattern: string): boolean {
  return path.matchesGlob(pattern.includes("/") ? file : path.basename(file), pattern);
}

/** ripgrep prints paths relative to its cwd only when given no path; an explicit "." would prefix "./". */
function searchTarget(p: string | undefined, ctx: ToolContext): string[] {
  const display = ctx.workspace.display(ctx.workspace.resolve(p ?? "."));
  return display === "." ? [] : [display];
}

async function ripgrep(args: string[], ctx: ToolContext): Promise<string[]> {
  const result = await runProcess(rgPath, ["--no-require-git", ...args], {
    cwd: ctx.workspace.root,
    timeoutMs: SEARCH_TIMEOUT_MS,
    signal: ctx.signal,
  });
  if (result.timedOut) throw new ToolError("Search timed out; narrow it with `path` or `glob`.");
  if (result.code === 1) return [];
  if (result.code !== 0) throw new ToolError(result.output.trim() || `ripgrep exited with code ${result.code}`);
  return result.stdout.split("\n").filter((line) => line !== "");
}

function limitLines(lines: string[], max: number): string {
  if (lines.length <= max) return lines.join("\n");
  return `${lines.slice(0, max).join("\n")}\n[${lines.length - max} more results not shown; narrow the search]`;
}
