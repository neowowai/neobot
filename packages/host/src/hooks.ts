import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Hook, HookEvent, HookInput } from "@neobot/protocol";
import { z } from "zod";
import { runProcess } from "./process";
import { commandShell } from "./shell";

const MAX_HOOKS = 100;
const MAX_COMMAND_CHARS = 4_000;
const HOOK_TIMEOUT_MS = 60_000;
const MAX_HOOK_OUTPUT = 4_000;
const EVENTS: readonly HookEvent[] = ["before_tool", "after_tool", "task_done"];

const hookSchema = z.object({
  id: z.string().min(1),
  event: z.enum(["before_tool", "after_tool", "task_done"]),
  tools: z.array(z.string().min(1).max(200)).max(50),
  command: z.string().min(1).max(MAX_COMMAND_CHARS),
  project: z.string().nullable(),
  enabled: z.boolean(),
});

/** What a session's hooks are asked. Each answer is for the model or the user to read. */
export interface SessionHooks {
  /** Before a call that is about to run: a string refuses it, and is what the model is told. */
  beforeTool(call: ToolCall, signal?: AbortSignal): Promise<string | null>;
  /** After a call that ran without failing: a string is added to the result the model reads. */
  afterTool(call: ToolCall & { output: string }, signal?: AbortSignal): Promise<string | null>;
  /** When the agent has finished answering a message: a string is a failure the user is told of. */
  taskDone(finalText: string, signal?: AbortSignal): Promise<string | null>;
}

export interface ToolCall {
  tool: string;
  input: unknown;
  /** The file the call reads or writes, for a hook that works on it. */
  file?: string;
}

/**
 * The user's hooks, in `<data dir>/hooks.json`. A hook is a shell command that runs as the
 * user, outside the sandbox, so it is read from the data folder alone, which no command or
 * file tool of the agent's can write, and never from a project: cloning a repository must not
 * be enough to have its commands run.
 */
export class HookStore {
  readonly file: string;
  private current: Hook[] | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "hooks.json");
  }

  async list(): Promise<Hook[]> {
    return (await this.load()).map((h) => ({ ...h, tools: [...h.tools] }));
  }

  /** Adds a hook, or changes the one with `id`. */
  async save(input: HookInput, id: string | null): Promise<Hook> {
    const all = await this.load();
    if (!EVENTS.includes(input.event)) throw new Error(`Unknown hook event ${String(input.event)}.`);
    const command = String(input.command).trim();
    if (command === "") throw new Error("A hook needs a command to run.");
    if (command.length > MAX_COMMAND_CHARS) throw new Error(`A hook's command is at most ${MAX_COMMAND_CHARS} characters.`);
    const tools = input.event === "task_done" ? [] : [...new Set((input.tools ?? []).map((t) => String(t).trim()).filter(Boolean))];
    if (id !== null && !all.some((h) => h.id === id)) throw new Error("That hook no longer exists.");
    if (id === null && all.length >= MAX_HOOKS) throw new Error(`There can be at most ${MAX_HOOKS} hooks.`);
    const hook: Hook = {
      id: id ?? randomUUID(),
      event: input.event,
      tools,
      command,
      project: input.project === null || input.project === undefined ? null : path.resolve(String(input.project)),
      enabled: input.enabled !== false,
    };
    this.current = id === null ? [...all, hook] : all.map((h) => (h.id === id ? hook : h));
    await this.write();
    return hook;
  }

  async remove(id: string): Promise<void> {
    const all = await this.load();
    if (!all.some((h) => h.id === id)) return;
    this.current = all.filter((h) => h.id !== id);
    await this.write();
  }

  private async load(): Promise<Hook[]> {
    if (this.current) return this.current;
    let loaded: Hook[] = [];
    try {
      const saved: unknown = JSON.parse(await readFile(this.file, "utf8"));
      if (Array.isArray(saved)) loaded = saved.flatMap((entry) => (hookSchema.safeParse(entry).success ? [hookSchema.parse(entry)] : [])).slice(0, MAX_HOOKS);
    } catch {
      // No file yet, or one that cannot be read: no hook runs.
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

/** A hook's command, short enough to name it by. */
function nameOf(hook: Hook): string {
  const line = hook.command.split("\n")[0]?.trim() ?? "";
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

function matches(hook: Hook, event: HookEvent, project: string, tool?: string): boolean {
  if (!hook.enabled || hook.event !== event) return false;
  if (hook.project !== null && hook.project !== project) return false;
  return tool === undefined || hook.tools.length === 0 || hook.tools.includes(tool);
}

/**
 * The hooks of one session: those for every project and for its own, read again each time, so a
 * change in Settings applies to the next call. A hook gets what it is about as JSON on its
 * standard input and in NEOBOT_ variables, never as text in its command: a tool's input is the
 * model's, and may come from a file or a web page.
 */
export function sessionHooks(store: HookStore, place: { sessionId: () => string; project: string; cwd: string }): SessionHooks {
  const run = async (hook: Hook, payload: Record<string, unknown>, extra: NodeJS.ProcessEnv, signal?: AbortSignal) => {
    const about = { event: hook.event, session: place.sessionId(), project: place.project, cwd: place.cwd, ...payload };
    const env: NodeJS.ProcessEnv = { ...process.env, NEOBOT_HOOK_EVENT: hook.event, NEOBOT_SESSION: place.sessionId(), NEOBOT_PROJECT: place.project, ...extra };
    try {
      const shell = commandShell();
      const result = await runProcess(shell.file, shell.args(hook.command), { cwd: place.cwd, env, timeoutMs: HOOK_TIMEOUT_MS, signal, maxBytes: 200_000, input: JSON.stringify(about) });
      const output = result.output.trim();
      const said = output.length > MAX_HOOK_OUTPUT ? `${output.slice(0, MAX_HOOK_OUTPUT)}\n[… cut short]` : output;
      if (result.aborted) return { ok: false, said: "it was stopped with the task." };
      if (result.timedOut) return { ok: false, said: `it did not finish in ${HOOK_TIMEOUT_MS / 1000} seconds.` };
      return { ok: result.code === 0, said: said || `it exited with code ${result.code}.` };
    } catch (err) {
      return { ok: false, said: `it could not be started: ${(err as Error).message}` };
    }
  };
  const toolEnv = (call: ToolCall): NodeJS.ProcessEnv => ({
    NEOBOT_TOOL: call.tool,
    NEOBOT_TOOL_INPUT: JSON.stringify(call.input ?? null),
    ...(call.file !== undefined && { NEOBOT_FILE: call.file }),
  });
  const hooksFor = async (event: HookEvent, tool?: string) => (await store.list()).filter((hook) => matches(hook, event, place.project, tool));

  return {
    beforeTool: async (call, signal) => {
      for (const hook of await hooksFor("before_tool", call.tool)) {
        const { ok, said } = await run(hook, { tool: call.tool, input: call.input, file: call.file }, toolEnv(call), signal);
        if (!ok) return `Not run: the user's hook “${nameOf(hook)}” refused this call:\n${said}`;
      }
      return null;
    },
    afterTool: async (call, signal) => {
      const notes: string[] = [];
      for (const hook of await hooksFor("after_tool", call.tool)) {
        const { ok, said } = await run(hook, { tool: call.tool, input: call.input, file: call.file, output: call.output }, toolEnv(call), signal);
        if (!ok) notes.push(`[The user's hook “${nameOf(hook)}” ran after this call and reported:\n${said}]`);
      }
      return notes.length > 0 ? notes.join("\n\n") : null;
    },
    taskDone: async (finalText, signal) => {
      const failures: string[] = [];
      for (const hook of await hooksFor("task_done")) {
        const { ok, said } = await run(hook, { finalText }, {}, signal);
        if (!ok) failures.push(`The hook “${nameOf(hook)}” failed: ${said}`);
      }
      return failures.length > 0 ? failures.join("\n") : null;
    },
  };
}
