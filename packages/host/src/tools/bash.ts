import { z } from "zod";
import type { JobOutput } from "../background";
import { runProcess } from "../process";
import { commandShell } from "../shell";
import { defineTool, ToolError } from "./types";

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 600_000;

/** How a refusal by the sandbox shows in a program's output: a denied file operation, or a name or host that cannot be reached. */
const SANDBOX_REFUSAL =
  /Operation not permitted|Permission denied|EPERM|EACCES|Could not resolve host|ENOTFOUND|EAI_AGAIN|ENETUNREACH|Network is unreachable|getaddrinfo|nodename nor servname|Temporary failure in name resolution/i;

const SEATBELT_HOLDS = "no network beyond this computer, and no changes outside the workspace and temporary folders";

const SHELL_OPERATORS = /[;&|<>`$(){}\n\\]/;

const READ_ONLY_COMMANDS = new Set([
  "cat", "date", "df", "diff", "du", "echo", "file", "grep", "head", "ls", "pwd",
  "rg", "stat", "tail", "tree", "uname", "wc", "which",
]);
const READ_ONLY_GIT = new Set(["blame", "diff", "log", "ls-files", "rev-parse", "show", "status"]);
const TWO_WORD_PREFIX = new Set(["bun", "cargo", "docker", "git", "go", "make", "npm", "npx", "pnpm", "yarn"]);

export const bashTool = defineTool({
  name: "bash",
  description:
    "Run a shell command with bash in the workspace directory and return its combined stdout and stderr. " +
    "Each call starts a fresh shell in the workspace directory, so `cd` and exported variables do not carry over; " +
    "use paths relative to the workspace or the tool's own directory flags (e.g. `npm --prefix web test`). " +
    "Use it for tests, builds, linters, git, and package managers. Commands get no stdin, so avoid interactive " +
    "programs and pass non-interactive flags. Default timeout 2 minutes, maximum 10. " +
    "Prefer read_file, glob and grep over cat, find and grep in the shell. " +
    "Commands may run in a sandbox: they can then change files only in the workspace and temporary folders " +
    "(not .git/hooks or .git/config), cannot read credential folders such as ~/.ssh, and reach no network except " +
    "this computer's own. A command the sandbox stopped says so in its result. Only when the task needs what " +
    "the sandbox forbids, such as installing packages, pushing to a remote or `git init`, run the command " +
    "again with `unsandboxed: true`; the user is then asked first. " +
    "For a server, a watcher or anything else that keeps running, pass `background: true`: the call returns at once " +
    "with an id, bash_output reads what the command has printed since, and bash_stop ends it.",
  schema: z.object({
    command: z.string().min(1).describe("The command to run"),
    timeout_ms: z.number().int().min(1000).max(MAX_TIMEOUT_MS).optional().describe("Timeout in milliseconds"),
    unsandboxed: z
      .boolean()
      .optional()
      .describe("Run outside the sandbox, for a command that needs the internet or must change files outside the workspace"),
    background: z.boolean().optional().describe("Start the command and return at once, leaving it running; timeout_ms does not apply"),
  }),
  access: (input, ctx) => {
    const compound = SHELL_OPERATORS.test(input.command);
    const outside = ctx.sandbox !== undefined && input.unsandboxed === true;
    return {
      kind: "exec",
      paths: [],
      summary: oneLine(input.command),
      target: oneLine(input.command),
      // Allowing a command always inside the sandbox says nothing about running it outside.
      ruleKey: compound ? undefined : `${outside ? "bash-unsandboxed" : "bash"}:${commandPrefix(input.command)}`,
      readOnly: !compound && isReadOnly(input.command),
      // A sandbox still being proven holds the command, but earns it no trust: it is asked about as any other.
      sandboxed: ctx.sandbox !== undefined && !outside && ctx.sandbox.runner.experimental !== true,
      outsideSandbox: outside,
    };
  },
  run: async (input, ctx) => {
    const timeoutMs = input.timeout_ms ?? DEFAULT_TIMEOUT_MS;
    const held = ctx.sandbox && input.unsandboxed !== true ? ctx.sandbox : null;
    const shell = commandShell();
    const wrapped: { file: string; args: string[]; done?: () => Promise<void> } = held
      ? await held.runner.wrap(input.command, held.limits)
      : { file: shell.file, args: shell.args(input.command) };
    const { file, args } = wrapped;
    const env = { ...process.env, PAGER: "cat", GIT_PAGER: "cat", GIT_TERMINAL_PROMPT: "0", CI: "1" };
    if (input.background) {
      if (!ctx.background) throw new ToolError("Background commands are not available here. Run the command without background.");
      let id: string;
      try {
        id = ctx.background.start(oneLine(input.command), file, args, { cwd: ctx.workspace.root, env, onEnd: wrapped.done });
      } catch (err) {
        await wrapped.done?.().catch(() => {});
        throw new ToolError((err as Error).message);
      }
      // Long enough for a command that cannot start, or stops at once, to say so here.
      await ctx.background.settle(id, FIRST_LOOK_MS);
      return describeJob(ctx.background.read(id), `Started in the background as ${id}.`, "Read more of its output with bash_output, and end it with bash_stop.");
    }
    const result = await runProcess(file, args, {
      cwd: ctx.workspace.root,
      timeoutMs,
      signal: ctx.signal,
      env,
    }).finally(() => wrapped.done?.().catch(() => {}));
    const notes: string[] = [];
    if (result.truncated) notes.push("[output truncated at 2 MB]");
    if (result.timedOut) notes.push(`[timed out after ${timeoutMs / 1000}s and was killed]`);
    else if (result.aborted) notes.push("[interrupted by the user]");
    else if (result.code !== 0) notes.push(`[exit code ${result.code ?? "unknown"}]`);
    if (held && result.code !== 0 && SANDBOX_REFUSAL.test(result.output)) {
      notes.push(
        `[This ran in the sandbox (${held.runner.name}): ${held.runner.holds ?? SEATBELT_HOLDS}. ` +
          "If that is what stopped it and the task needs it, run it again with unsandboxed: true.]",
      );
    }
    const output = result.output.trimEnd() || "(no output)";
    return [output, ...notes].join("\n");
  },
});

const jobInput = z.object({ id: z.string().min(1).max(20).describe("The id a background command was started with, such as bg1") });

export const bashOutputTool = defineTool({
  name: "bash_output",
  description:
    "Read what a background command has printed since you last read it, and whether it is still running. " +
    "Output is kept only up to a limit, so read it while it matters.",
  schema: jobInput,
  access: (input, ctx) => {
    const command = ctx.background?.command(input.id) ?? input.id;
    return { kind: "exec", paths: [], summary: `read the output of ${command}`, target: command, readOnly: true };
  },
  run: async (input, ctx) => {
    const output = ctx.background?.read(input.id) ?? null;
    if (!output) throw new ToolError(unknownJob(input.id, ctx.background?.list() ?? []));
    return describeJob(output, "", "");
  },
});

export const bashStopTool = defineTool({
  name: "bash_stop",
  description: "Stop a background command, and whatever it started. Returns the output it had not shown yet.",
  schema: jobInput,
  access: (input, ctx) => {
    const command = ctx.background?.command(input.id) ?? input.id;
    return { kind: "exec", paths: [], summary: `stop ${command}`, target: command, readOnly: true };
  },
  run: async (input, ctx) => {
    const jobs = ctx.background;
    if (!jobs || jobs.command(input.id) === null) throw new ToolError(unknownJob(input.id, jobs?.list() ?? []));
    const stopped = await jobs.stop(input.id);
    return describeJob(jobs.read(input.id), stopped ? `Stopped ${input.id}.` : `${input.id} had already ended.`, "");
  },
});

const FIRST_LOOK_MS = 1_000;

function unknownJob(id: string, jobs: { id: string; command: string; running: boolean }[]): string {
  const known = jobs.map((j) => `${j.id} (${j.running ? "running" : "ended"}): ${j.command}`).join("\n");
  return `There is no background command ${id}.${known ? ` These exist:\n${known}` : " None has been started in this task."}`;
}

function describeJob(output: JobOutput | null, lead: string, tail: string): string {
  if (!output) return lead;
  const state = output.running ? "[still running]" : output.code === null ? "[ended: it was stopped]" : `[ended with exit code ${output.code}]`;
  const text = output.text.trimEnd();
  return [lead, output.dropped ? "[earlier output was dropped]" : "", text || "(no new output)", state, output.running ? tail : ""].filter(Boolean).join("\n");
}

function tokens(command: string): string[] {
  return command.trim().split(/\s+/).map((t) => t.replace(/^['"]|['"]$/g, ""));
}

function commandPrefix(command: string): string {
  const [first = "", second] = tokens(command);
  return TWO_WORD_PREFIX.has(first) && second && !second.startsWith("-") ? `${first} ${second}` : first;
}

function isReadOnly(command: string): boolean {
  const [first = "", second = "", ...rest] = tokens(command);
  const args = [second, ...rest].filter((t) => t !== "");
  const staysInWorkspace = args.every((t) => !t.startsWith("/") && !t.startsWith("~") && !t.includes(".."));
  if (!staysInWorkspace) return false;
  if (first === "git") return READ_ONLY_GIT.has(second);
  return READ_ONLY_COMMANDS.has(first);
}

function oneLine(command: string): string {
  const line = command.trim().split("\n")[0] ?? "";
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}
