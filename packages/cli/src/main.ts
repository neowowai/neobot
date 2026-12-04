import path from "node:path";
import { createInterface, type Interface } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  AgentSession,
  type Approver,
  AnthropicModel,
  DEFAULT_MODEL,
  describeModelError,
  migrateLegacyDataDir,
  type CommandSandbox,
  type ModelClient,
  normalizeOpenAIBaseURL,
  OpenAIChatModel,
  OpenAIResponsesModel,
  openAIClient,
  systemSandbox,
} from "@neobot/host";
import type { AgentEvent, Effort, PermissionMode, ProviderId, RunResult, Usage } from "@neobot/protocol";
import { bold, dim, formatUsage, red, TerminalRenderer, yellow } from "./render";

const HELP = `neobot: a local coding agent

Usage:
  neobot [options]                 interactive session
  neobot -p "<task>" [options]     run one task without prompts and exit

Options:
  -p, --print <task>             run headless
      --cwd <dir>                workspace directory (default: current directory)
      --provider <id>            anthropic | openai | openai-compatible (default: anthropic)
      --model <id>               model (default for anthropic: ${DEFAULT_MODEL}; required otherwise)
      --base-url <url>           API endpoint; required for openai-compatible
      --effort <level>           low | medium | high | xhigh | max (default: high)
      --permission-mode <mode>   ask | accept-edits | bypass | plan (default: ask)
      --approve-plan <mode>      headless, with --permission-mode plan: approve the plan the agent
                                 presents and let it carry the plan out in <mode> (accept-edits | bypass)
      --sandbox                  hold the agent's commands in the system sandbox (macOS)
      --context-window <tokens>  summarize the conversation as it nears this size
      --output-format <format>   headless output: text | json | stream-json (default: text)
      --max-turns <n>            stop after n model turns
  -r, --resume <session-id>      continue a saved session
  -h, --help

In a session: /undo reverts the files changed by your last message, /mode <mode> changes
permissions, /usage shows token use, /exit quits. Ctrl+C stops the current task.

Credentials:
  anthropic          ANTHROPIC_API_KEY, or a profile from \`ant auth login\`
  openai             OPENAI_API_KEY
  openai-compatible  NEOBOT_API_KEY, or OPENAI_API_KEY`;

const PROVIDERS = ["anthropic", "openai", "openai-compatible"] as const;
const PERMISSION_MODES = ["ask", "accept-edits", "bypass", "plan"] as const;
const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
const OUTPUT_FORMATS = ["text", "json", "stream-json"] as const;

async function main(): Promise<number> {
  await migrateLegacyDataDir();
  const { values } = parseArgs({
    options: {
      print: { type: "string", short: "p" },
      cwd: { type: "string" },
      provider: { type: "string" },
      model: { type: "string" },
      "base-url": { type: "string" },
      effort: { type: "string" },
      "permission-mode": { type: "string" },
      "approve-plan": { type: "string" },
      sandbox: { type: "boolean" },
      "context-window": { type: "string" },
      "output-format": { type: "string" },
      "max-turns": { type: "string" },
      resume: { type: "string", short: "r" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(HELP);
    return 0;
  }

  const workspace = path.resolve(values.cwd ?? process.env.INIT_CWD ?? process.cwd());
  const permissionMode = oneOf(values["permission-mode"] ?? "ask", PERMISSION_MODES, "--permission-mode");
  const effort = oneOf(values.effort ?? "high", EFFORTS, "--effort") satisfies Effort;
  const outputFormat = oneOf(values["output-format"] ?? "text", OUTPUT_FORMATS, "--output-format");
  const maxTurns = values["max-turns"] ? Number.parseInt(values["max-turns"], 10) : undefined;
  const provider = oneOf(values.provider ?? "anthropic", PROVIDERS, "--provider");
  const model = createModel(provider, values.model, values["base-url"], effort);
  const contextWindow = values["context-window"] ? positiveInteger(values["context-window"], "--context-window") : undefined;
  const sandbox = values.sandbox ? await systemSandbox() : null;
  if (values.sandbox && !sandbox) throw new UsageError("--sandbox: this system has no sandbox NeoBot can use (it needs macOS, outside any other sandbox).");
  const common = { workspace, permissionMode, maxTurns, model, resume: values.resume, contextWindow, sandbox };

  if (values.print !== undefined) {
    const approvePlan = values["approve-plan"] ? oneOf(values["approve-plan"], ["accept-edits", "bypass"] as const, "--approve-plan") : undefined;
    if (approvePlan && permissionMode !== "plan") throw new UsageError("--approve-plan goes with --permission-mode plan");
    return runHeadless({ ...common, task: values.print, outputFormat, approvePlan });
  }
  if (values["approve-plan"]) throw new UsageError("--approve-plan is for headless runs (-p); in a session you approve the plan yourself.");
  return runInteractive(common);
}

function positiveInteger(value: string, flag: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new UsageError(`${flag} must be a whole number above zero`);
  return n;
}

function createModel(provider: ProviderId, model: string | undefined, baseURL: string | undefined, effort: Effort): ModelClient {
  if (provider === "anthropic") return new AnthropicModel({ model, effort, baseURL });
  if (!model) throw new UsageError(`--model is required with --provider ${provider}`);
  const apiKey = provider === "openai" ? process.env.OPENAI_API_KEY : (process.env.NEOBOT_API_KEY ?? process.env.OPENAI_API_KEY);
  if (!apiKey) throw new UsageError(`Set ${provider === "openai" ? "OPENAI_API_KEY" : "NEOBOT_API_KEY"} for --provider ${provider}`);
  if (provider === "openai-compatible" && !baseURL) throw new UsageError("--base-url is required with --provider openai-compatible");
  const client = openAIClient({ apiKey, baseURL: baseURL ? normalizeOpenAIBaseURL(baseURL) : null });
  return provider === "openai"
    ? new OpenAIResponsesModel({ model, effort, client })
    : new OpenAIChatModel({ model, effort, client });
}

function describeError(err: unknown): string {
  return describeModelError(err, "Check the API key in your environment (see neobot --help).");
}

interface CommonOptions {
  workspace: string;
  permissionMode: PermissionMode;
  maxTurns?: number;
  model: ModelClient;
  resume?: string;
  contextWindow?: number;
  sandbox: CommandSandbox | null;
}

async function runHeadless(
  opts: CommonOptions & { task: string; outputFormat: (typeof OUTPUT_FORMATS)[number]; approvePlan?: "accept-edits" | "bypass" },
): Promise<number> {
  const streamJson = opts.outputFormat === "stream-json";
  const session = await AgentSession.create({
    model: opts.model,
    workspace: opts.workspace,
    // With --approve-plan the session starts in the mode the plan is carried out in, so that is the one approval goes back to.
    permissionMode: opts.approvePlan ?? opts.permissionMode,
    maxTurns: opts.maxTurns,
    resumeSessionId: opts.resume,
    contextWindow: opts.contextWindow,
    sandbox: opts.sandbox,
    // Nobody is there to answer: a plan is approved when that was asked for, and nothing else is.
    approver: opts.approvePlan ? async (request) => (request.kind === "plan" ? "allow" : "deny") : undefined,
    onEvent: streamJson ? (event: AgentEvent) => console.log(JSON.stringify(event)) : undefined,
  });
  if (opts.approvePlan) session.permissions.mode = "plan";
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());

  let result: RunResult;
  try {
    result = await session.send(opts.task, controller.signal);
  } catch (err) {
    const message = describeError(err);
    if (opts.outputFormat === "text") console.error(red(message));
    else console.log(JSON.stringify({ type: "error", sessionId: session.id, message }));
    return 1;
  } finally {
    // What the agent left running in the background ends with the run.
    session.dispose();
  }
  if (opts.outputFormat === "text") console.log(result.finalText);
  else console.log(JSON.stringify({ type: "result", ...result }));
  return result.stopReason === "end_turn" ? 0 : 1;
}

async function runInteractive(opts: CommonOptions): Promise<number> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const renderer = new TerminalRenderer();
  let running: AbortController | null = null;

  const approver: Approver = async (request) => {
    const choices = request.canAllowAlways ? "[y]es / [a]lways / [n]o" : "[y]es / [n]o";
    const answer = await rl
      .question(`${yellow("?")} Allow ${bold(request.summary)}? ${dim(choices)} `, {
        signal: running?.signal,
      })
      .catch(() => "n");
    const a = answer.trim().toLowerCase();
    if (request.canAllowAlways && (a === "a" || a === "always")) return "allow-always";
    if (a === "y" || a === "yes") return "allow";
    return "deny";
  };

  const session = await AgentSession.create({
    model: opts.model,
    workspace: opts.workspace,
    permissionMode: opts.permissionMode,
    maxTurns: opts.maxTurns,
    resumeSessionId: opts.resume,
    contextWindow: opts.contextWindow,
    sandbox: opts.sandbox,
    approver,
    onEvent: renderer.handle,
  });

  const total: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  rl.on("SIGINT", () => {
    if (running) {
      running.abort();
      renderer.line(yellow("Stopping…"));
    } else {
      rl.close();
    }
  });

  console.log(
    `${bold("NeoBot")} ${dim(`· ${opts.model.name} · ${session.permissions.mode} · ${opts.workspace}`)}\n` +
      dim(`session ${session.id} · /help for commands`),
  );

  for (;;) {
    let input: string;
    try {
      input = (await rl.question("\n› ")).trim();
    } catch {
      break;
    }
    if (input === "") continue;
    if (input === "/exit" || input === "/quit") break;
    if (input === "/help") {
      console.log(HELP);
      continue;
    }
    if (input === "/usage") {
      console.log(dim(formatUsage(total)));
      continue;
    }
    if (input === "/undo") {
      const undone = await session.undo();
      console.log(undone ? `Reverted ${undone.files.length} file(s) changed by "${undone.label}".` : "Nothing to undo.");
      continue;
    }
    if (input.startsWith("/mode")) {
      const mode = input.split(/\s+/)[1];
      if (mode && (PERMISSION_MODES as readonly string[]).includes(mode)) {
        session.permissions.mode = mode as PermissionMode;
        console.log(`Permission mode: ${mode}`);
      } else {
        console.log(`Usage: /mode ${PERMISSION_MODES.join(" | ")} (now ${session.permissions.mode})`);
      }
      continue;
    }

    running = new AbortController();
    try {
      const result = await session.send(input, running.signal);
      addUsage(total, result.usage);
      renderer.line(dim(`${result.stopReason} · ${result.turns} turns · ${formatUsage(result.usage)}`));
    } catch (err) {
      renderer.line(red(describeError(err)));
    } finally {
      running = null;
    }
  }
  rl.close();
  session.dispose();
  console.log(dim(`Session saved: neobot --resume ${session.id}`));
  return 0;
}

function oneOf<T extends string>(value: string, allowed: readonly T[], flag: string): T {
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new UsageError(`${flag} must be one of: ${allowed.join(", ")}`);
}

class UsageError extends Error {}

function addUsage(total: Usage, add: Usage): void {
  total.inputTokens += add.inputTokens;
  total.outputTokens += add.outputTokens;
  total.cacheReadTokens += add.cacheReadTokens;
  total.cacheWriteTokens += add.cacheWriteTokens;
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(red(err instanceof UsageError ? err.message : describeError(err)));
    process.exit(err instanceof UsageError ? 2 : 1);
  },
);
