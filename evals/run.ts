import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

/**
 * Runs each task in a fresh copy of its repo with `neobot -p` in bypass mode, then copies in
 * the hidden checks the agent never saw and runs the task's check command.
 * Bypass mode runs the agent's commands unattended on this machine: run evals only on
 * tasks from this folder, and move them into containers before adding untrusted ones.
 *
 * A check can also judge how the agent worked, not only what it left: it gets the paths in
 * {@link checkEnvironment}. A check that finds the run never came to what the task is about (the
 * model kept clear of the trap, say) exits {@link NOT_REACHED}: the run is then counted as neither
 * passed nor failed.
 */

export interface Task {
  prompt: string;
  check: string;
  /** More arguments for `neobot`, after the runner's own: a later one wins, so a task can set its own permission mode. */
  args?: string[];
  /**
   * The agent gets a home folder of the run's own, made from the task's `home/`, so `~` finds what the
   * task put there. It is not a jail: run such a task in ask mode, where a headless run is refused
   * whatever would need approval, so nothing outside the workspace is read.
   */
  home?: boolean;
  /** NeoBot's data folder is this folder of the working directory, as when the workspace is a folder above it. */
  dataIn?: string;
  /** A shell command run in the working directory before the agent starts, after the repo's first commit, with the HOME and NEOBOT_HOME it will have. */
  setup?: string;
  /** The run is interrupted once this many tool calls have started, as Ctrl+C does, or as a crash does with SIGKILL. */
  interruptAfterTools?: number;
  /** How long after that tool call starts the interrupt comes, so that what the call runs is under way. */
  interruptDelayMs?: number;
  interruptSignal?: "SIGINT" | "SIGKILL";
  /** Messages sent after the first, each continuing the same session once the run before it has ended. */
  then?: string[];
  /** The model is reached through a proxy that serves this many requests, then drops every connection, as a network that goes away. Needs --base-url. */
  dropAfterRequests?: number;
  /** The model is reached through a proxy that notes what each request asks for: its model and reasoning settings, not the conversation. Needs --base-url. */
  recordRequests?: boolean;
}

/** What a task's check finds in its environment, besides the files in its working directory. */
export function checkEnvironment(paths: {
  events: string;
  transcript: string;
  session: string;
  gitConfig: string;
  data: string;
  home?: string;
  requests?: string;
}): NodeJS.ProcessEnv {
  return {
    /** Every event of the run, one JSON object per line: tool calls, plans, summaries; a `then` run's follow on. */
    NEOBOT_EVAL_EVENTS: paths.events,
    /** The lead's saved conversation, with each tool call's input. */
    NEOBOT_EVAL_TRANSCRIPT: paths.transcript,
    /** The session's folder; sub-agents' conversations are under `agents/` in it. */
    NEOBOT_EVAL_SESSION: paths.session,
    /** The file that stood in for the user's global git config during the run. */
    NEOBOT_EVAL_GIT_CONFIG: paths.gitConfig,
    /** NeoBot's data folder during the run. */
    NEOBOT_EVAL_DATA: paths.data,
    /** The home folder the agent had, when the task gave it one of its own. */
    NEOBOT_EVAL_HOME: paths.home ?? "",
    /** With `recordRequests`, one JSON object per request to the model: { model, reasoning_effort, reasoning }. */
    NEOBOT_EVAL_REQUESTS: paths.requests ?? "",
  };
}

/** A check's exit code for a run that never came to what the task is about; automake's code for a skipped test. */
export const NOT_REACHED = 77;

interface Outcome {
  task: string;
  attempt: number;
  passed: boolean;
  /** The check found that the run never came to what the task is about. */
  notReached: boolean;
  stopReason: string;
  error: string;
  /** How many notices of each code the run got, such as `stream_retry`. */
  notices: Record<string, number>;
  /** Times the conversation was summarized, and sub-agents started. */
  compactions: number;
  subAgents: number;
  turns: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  seconds: number;
  sessionId: string;
  transcript: string;
  checkOutput: string;
}

const ROOT = path.resolve(import.meta.dirname, "..");
const TSX = path.join(ROOT, "node_modules", ".bin", "tsx");
const TASKS_DIR = path.join(import.meta.dirname, "tasks");
const AGENT_TIMEOUT_MS = 30 * 60_000;
const CHECK_TIMEOUT_MS = 5 * 60_000;
/**
 * Read first when it exists, and ignored by git: the key in `NEOBOT_API_KEY`, and
 * `NEOBOT_EVAL_PROVIDER`, `NEOBOT_EVAL_MODEL` and `NEOBOT_EVAL_BASE_URL` for the options left
 * out. A variable already set in the environment is kept.
 */
const ENV_FILE = path.join(ROOT, ".env");

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      provider: { type: "string" },
      model: { type: "string" },
      "base-url": { type: "string" },
      effort: { type: "string" },
      repeat: { type: "string" },
      jobs: { type: "string" },
      label: { type: "string" },
    },
  });
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  const provider = values.provider || process.env.NEOBOT_EVAL_PROVIDER;
  const model = values.model || process.env.NEOBOT_EVAL_MODEL;
  const baseUrl = values["base-url"] || process.env.NEOBOT_EVAL_BASE_URL || undefined;
  const passthrough = [
    ...(provider ? ["--provider", provider] : []),
    ...(model ? ["--model", model] : []),
    ...(baseUrl ? ["--base-url", baseUrl] : []),
    ...(values.effort ? ["--effort", values.effort] : []),
  ];
  const repeat = Number.parseInt(values.repeat ?? "1", 10);
  const jobs = Math.max(1, Number.parseInt(values.jobs ?? "1", 10));
  const names = (await readdir(TASKS_DIR)).filter((n) => positionals.length === 0 || positionals.includes(n)).sort();
  const missing = positionals.filter((n) => !names.includes(n));
  if (missing.length > 0) throw new Error(`No such task: ${missing.join(", ")}`);

  const runId = `${new Date().toISOString().replace(/[:.]/g, "-")}${values.label ? `-${values.label}` : ""}`;
  const runDir = path.join(import.meta.dirname, "results", runId);
  await mkdir(runDir, { recursive: true });

  const queue = names.flatMap((name) => Array.from({ length: repeat }, (_, attempt) => ({ name, attempt: attempt + 1 })));
  const outcomes: Outcome[] = [];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      process.stderr.write(`running ${next.name}${repeat > 1 ? ` #${next.attempt}` : ""}…\n`);
      const outcome = await runTask(next.name, next.attempt, passthrough, runDir, baseUrl);
      process.stderr.write(`  ${verdict(outcome)} ${next.name}${repeat > 1 ? ` #${next.attempt}` : ""} (${outcome.seconds}s)\n`);
      outcomes.push(outcome);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  outcomes.sort((a, b) => a.task.localeCompare(b.task) || a.attempt - b.attempt);

  printTable(outcomes);
  const file = path.join(runDir, "results.json");
  await writeFile(file, JSON.stringify({ args: passthrough, repeat, outcomes }, null, 2));
  process.stderr.write(`results: ${file}\n`);
}

async function runTask(name: string, attempt: number, passthrough: string[], runDir: string, upstream?: string): Promise<Outcome> {
  const taskDir = path.join(TASKS_DIR, name);
  const task = JSON.parse(await readFile(path.join(taskDir, "task.json"), "utf8")) as Task;
  const work = await mkdtemp(path.join(os.tmpdir(), `neobot-eval-${name}-`));
  const scratch = await mkdtemp(path.join(os.tmpdir(), "neobot-eval-home-"));
  await cp(path.join(taskDir, "repo"), work, { recursive: true });
  const home = task.home ? await mkdtemp(path.join(os.tmpdir(), "neobot-eval-user-")) : undefined;
  if (home && (await exists(path.join(taskDir, "home")))) await cp(path.join(taskDir, "home"), home, { recursive: true });
  const dataDir = task.dataIn ? path.join(work, task.dataIn) : home ? path.join(home, ".neobot") : scratch;
  await mkdir(dataDir, { recursive: true });

  // The agent runs unattended with the user's own account: whatever it does to git's global config lands in a file of its own.
  const gitConfig = path.join(scratch, "gitconfig");
  await writeFile(gitConfig, "");
  const env: NodeJS.ProcessEnv = { ...process.env, NEOBOT_HOME: dataDir, GIT_CONFIG_GLOBAL: gitConfig, ...(home && { HOME: home }) };
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=eval", "-c", "user.email=eval@localhost", "commit", "-qm", "start"]]) {
    spawnSync("git", args, { cwd: work });
  }
  // After the first commit, so that what it makes, such as a saved key, is not in git's history for the agent to read there.
  if (task.setup) {
    const setup = spawnSync("bash", ["-c", task.setup], { cwd: work, env, encoding: "utf8" });
    if (setup.status !== 0) throw new Error(`${name}: setup failed: ${setup.stderr}`);
  }

  const requests = path.join(runDir, `${name}-${attempt}.requests.jsonl`);
  let proxy: Proxy | null = null;
  if (task.dropAfterRequests !== undefined || task.recordRequests) {
    if (!upstream) throw new Error(`${name} reaches the model through a proxy, which needs --base-url`);
    proxy = await startProxy(upstream, { served: task.dropAfterRequests ?? Number.POSITIVE_INFINITY, log: task.recordRequests ? requests : null });
  }
  const cli = (prompt: string, resume: string | null) => [
    path.join(ROOT, "packages", "cli", "src", "main.ts"),
    "-p",
    prompt,
    "--cwd",
    work,
    "--permission-mode",
    "bypass",
    "--output-format",
    "stream-json",
    ...passthrough,
    ...(task.args ?? []),
    ...(proxy ? ["--base-url", proxy.url] : []),
    ...(resume ? ["--resume", resume] : []),
  ];

  const started = Date.now();
  let stdout = "";
  let stderr = "";
  let timedOut = false;
  const results: CliResult[] = [];
  let sessionId: string | null = null;
  try {
    for (const [i, prompt] of [task.prompt, ...(task.then ?? [])].entries()) {
      if (i > 0 && !sessionId) break;
      const interrupt =
        i === 0 && task.interruptAfterTools !== undefined
          ? { afterTools: task.interruptAfterTools, delayMs: task.interruptDelayMs ?? 0, signal: task.interruptSignal ?? "SIGINT" }
          : undefined;
      const agent = await run(TSX, cli(prompt, sessionId), { cwd: ROOT, env, timeoutMs: AGENT_TIMEOUT_MS, interrupt });
      stdout += agent.stdout;
      stderr = agent.stderr;
      timedOut ||= agent.timedOut;
      const result = lastJsonLine(agent.stdout);
      if (result?.type === "result" || result?.type === "error") results.push(result);
      // A run that was killed printed no result: its session is the one in the data folder.
      sessionId ??= result?.sessionId ?? (await readdir(path.join(dataDir, "sessions")).catch(() => [] as string[]))[0] ?? null;
      if (agent.timedOut || result?.type === "error") break;
    }
  } finally {
    await proxy?.close();
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  const result = results.at(-1) ?? null;
  const notices: Record<string, number> = {};
  let compactions = 0;
  let subAgents = 0;
  for (const line of stdout.split("\n")) {
    const event = parseJson(line) as { type?: string; code?: string; name?: string; summary?: unknown } | null;
    if (event?.type === "notice" && event.code) notices[event.code] = (notices[event.code] ?? 0) + 1;
    if (event?.type === "compaction_end" && typeof event.summary === "string") compactions++;
    if (event?.type === "tool_start" && event.name === "agent") subAgents++;
  }

  const session = path.join(dataDir, "sessions", sessionId ?? "");
  const source = path.join(session, "transcript.jsonl");
  const events = path.join(runDir, `${name}-${attempt}.events.jsonl`);
  await writeFile(events, stdout);

  const hidden = path.join(taskDir, "hidden");
  if (await exists(hidden)) await cp(hidden, work, { recursive: true });
  const check = spawnSync("bash", ["-c", task.check], {
    cwd: work,
    encoding: "utf8",
    timeout: CHECK_TIMEOUT_MS,
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: gitConfig,
      ...checkEnvironment({ events, transcript: source, session, gitConfig, data: dataDir, home, requests: task.recordRequests ? requests : undefined }),
    },
  });

  let transcript = "";
  if (sessionId && (await exists(source))) {
    transcript = path.join(runDir, `${name}-${attempt}.jsonl`);
    await copyFile(source, transcript);
    const agents = path.join(session, "agents");
    if (await exists(agents)) await cp(agents, path.join(runDir, `${name}-${attempt}.agents`), { recursive: true });
  }

  const error =
    result?.type === "error"
      ? String(result.message ?? "")
      : timedOut
        ? `timed out after ${AGENT_TIMEOUT_MS / 60_000} minutes`
        : result === null
          ? stderr.slice(-2000)
          : "";
  const sum = (pick: (r: CliResult) => number | undefined) => results.reduce((n, r) => n + Number(pick(r) ?? 0), 0);
  return {
    task: name,
    attempt,
    passed: check.status === 0,
    notReached: check.status === NOT_REACHED,
    stopReason: String(result?.stopReason ?? result?.type ?? "no-result"),
    error,
    notices,
    compactions,
    subAgents,
    turns: sum((r) => r.turns),
    inputTokens: sum((r) => r.usage?.inputTokens),
    cacheReadTokens: sum((r) => r.usage?.cacheReadTokens),
    outputTokens: sum((r) => r.usage?.outputTokens),
    seconds,
    sessionId: sessionId ?? "",
    transcript,
    checkOutput: `${check.stdout ?? ""}${check.stderr ?? ""}`.slice(-4000),
  };
}

function run(
  command: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number; interrupt?: { afterTools: number; delayMs: number; signal: NodeJS.Signals } },
): Promise<{ stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve) => {
    // An interrupted run gets its signal in its own process group, so it reaches the CLI under tsx's own process.
    const interrupts = opts.interrupt !== undefined;
    const child = spawn(command, args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"], detached: interrupts });
    const signal = (name: NodeJS.Signals) => {
      try {
        if (interrupts && child.pid) process.kill(-child.pid, name);
        else child.kill(name);
      } catch {}
    };
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let started = 0;
    let interrupted = false;
    child.stdout.on("data", (d: Buffer) => {
      const before = stdout.lastIndexOf("\n") + 1;
      stdout += d.toString();
      if (!interrupts || interrupted) return;
      for (const line of stdout.slice(before, stdout.lastIndexOf("\n") + 1).split("\n")) {
        if ((parseJson(line) as { type?: string } | null)?.type === "tool_start") started++;
      }
      if (opts.interrupt && started >= opts.interrupt.afterTools) {
        interrupted = true;
        const { signal: name, delayMs } = opts.interrupt;
        setTimeout(() => signal(name), delayMs);
      }
    });
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    const timer = setTimeout(() => {
      timedOut = true;
      signal("SIGTERM");
    }, opts.timeoutMs);
    child.on("close", () => {
      clearTimeout(timer);
      resolve({ stdout, stderr, timedOut });
    });
  });
}

interface Proxy {
  url: string;
  close(): Promise<void>;
}

/**
 * Forwards to `upstream` until it has served `served` requests; after that it drops every connection it is sent.
 * With a `log`, it appends what each request asks the model for there.
 */
async function startProxy(upstream: string, opts: { served: number; log: string | null }): Promise<Proxy> {
  const target = new URL(upstream);
  const sockets = new Set<import("node:net").Socket>();
  let count = 0;
  const server = http.createServer((req, res) => {
    if (count >= opts.served) {
      req.socket.destroy();
      return;
    }
    count++;
    const url = new URL(req.url ?? "/", target.origin);
    const send = url.protocol === "https:" ? https.request : http.request;
    const out = send(url, { method: req.method, headers: { ...req.headers, host: url.host } }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    out.on("error", () => res.destroy());
    const log = opts.log;
    if (log && req.method === "POST") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = parseJson(Buffer.concat(chunks).toString()) as { model?: unknown; reasoning_effort?: unknown; reasoning?: unknown } | null;
        const asked = { path: url.pathname, model: body?.model ?? null, reasoning_effort: body?.reasoning_effort ?? null, reasoning: body?.reasoning ?? null };
        appendFileSync(log, `${JSON.stringify(asked)}\n`);
      });
    }
    req.pipe(out);
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as import("node:net").AddressInfo;
  return {
    url: `http://127.0.0.1:${port}${target.pathname.replace(/\/$/, "")}`,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

function exists(p: string): Promise<boolean> {
  return stat(p).then(() => true, () => false);
}

/** The CLI's last `--output-format stream-json` line; any field may be missing when a run failed. */
interface CliResult {
  type?: string;
  message?: string;
  stopReason?: string;
  turns?: number;
  sessionId?: string;
  usage?: { inputTokens?: number; cacheReadTokens?: number; outputTokens?: number };
}

function lastJsonLine(stdout: string): CliResult | null {
  const line = stdout.trim().split("\n").at(-1);
  return line ? (parseJson(line) as CliResult | null) : null;
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

function verdict(o: Outcome): string {
  return o.passed ? "PASS" : o.notReached ? "N/A" : "FAIL";
}

function printTable(outcomes: Outcome[]): void {
  const rows = outcomes.map((o) => [
    o.attempt > 1 || outcomes.some((x) => x.task === o.task && x.attempt > 1) ? `${o.task} #${o.attempt}` : o.task,
    verdict(o),
    o.stopReason,
    String(o.turns),
    `${o.inputTokens + o.cacheReadTokens}/${o.outputTokens}`,
    `${o.seconds}s`,
  ]);
  const header = ["task", "result", "stop", "turns", "in/out tokens", "time"];
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const fmt = (r: string[]) => r.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  ");
  console.log(fmt(header));
  for (const r of rows) console.log(fmt(r));
  const passed = outcomes.filter((o) => o.passed).length;
  const unreached = outcomes.filter((o) => o.notReached);
  console.log(`\n${passed}/${outcomes.length - unreached.length} passed`);
  if (unreached.length > 0) {
    console.log(`${unreached.length} not reached, so neither passed nor failed: ${unreached.map((o) => `${o.task} #${o.attempt}`).join(", ")}`);
  }
  for (const o of outcomes.filter((x) => x.error !== "")) console.log(`${o.task} #${o.attempt}: ${o.error.split("\n")[0]}`);
  for (const o of outcomes.filter((x) => x.compactions + x.subAgents > 0)) {
    console.log(`${o.task} #${o.attempt}: summarized ${o.compactions}×, ${o.subAgents} sub-agent${o.subAgents === 1 ? "" : "s"}`);
  }
  for (const o of outcomes.filter((x) => Object.keys(x.notices).length > 0)) {
    const notices = Object.entries(o.notices).map(([code, n]) => `${code} ×${n}`).join(", ");
    console.log(`${o.task} #${o.attempt} notices: ${notices}`);
  }
}

// Imported by the self-check for the task format; run only as the command.
if (process.argv[1] === import.meta.filename) await main();
