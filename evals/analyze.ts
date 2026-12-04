import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Summarizes one or more eval runs from their results.json and saved transcripts:
 * pass rates, cost, and how the agent used its tools.
 * Usage: pnpm -s tsx evals/analyze.ts [--merge] evals/results/<run> [more runs…]
 * With --merge, the runs are summarized together as one.
 */

interface Outcome {
  task: string;
  attempt: number;
  passed: boolean;
  /** Absent in runs from before a check could find the run never came to what the task is about. */
  notReached?: boolean;
  stopReason: string;
  error: string;
  turns: number;
  inputTokens: number;
  cacheReadTokens: number;
  outputTokens: number;
  seconds: number;
  transcript: string;
  /** Absent in runs from before these were counted. */
  compactions?: number;
  subAgents?: number;
}

interface Block {
  type: string;
  text?: string;
  name?: string;
  id?: string;
  input?: Record<string, unknown>;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

interface Message {
  role: "user" | "assistant";
  content: string | Block[];
}

interface ToolStats {
  calls: number;
  errors: number;
  errorKinds: Map<string, number>;
}

const SHELL_DUPLICATES_TOOLS = /^\s*(cat|head|tail|sed -n|grep|rg|find|ls|nl)\b/;

async function main(): Promise<void> {
  const merge = process.argv[2] === "--merge";
  const runs = process.argv.slice(merge ? 3 : 2);
  if (runs.length === 0) throw new Error("Pass one or more run directories.");
  if (merge) await analyze(runs);
  else for (const run of runs) await analyze([run]);
}

async function analyze(runDirs: string[]): Promise<void> {
  const data = { args: [] as string[], outcomes: [] as Outcome[] };
  for (const dir of runDirs) {
    const run = JSON.parse(await readFile(path.join(dir, "results.json"), "utf8")) as { args: string[]; outcomes: Outcome[] };
    data.args = run.args;
    data.outcomes.push(...run.outcomes);
  }
  console.log(`\n# ${runDirs.map((d) => path.basename(d)).join(" + ")}  ${data.args.join(" ")}`);

  const byTask = new Map<string, Outcome[]>();
  for (const o of data.outcomes) byTask.set(o.task, [...(byTask.get(o.task) ?? []), o]);
  console.log("\ntask                        pass   turns  in(k)  cache%  out(k)  secs");
  for (const [task, list] of byTask) {
    const passed = list.filter((o) => o.passed).length;
    const judged = list.filter((o) => !o.notReached).length;
    const avg = (f: (o: Outcome) => number) => list.reduce((s, o) => s + f(o), 0) / list.length;
    const input = avg((o) => o.inputTokens + o.cacheReadTokens);
    const cache = avg((o) => o.cacheReadTokens) / Math.max(1, input);
    console.log(
      `${task.padEnd(28)}${(judged === 0 ? "n/a" : `${passed}/${judged}`).padEnd(7)}${avg((o) => o.turns).toFixed(1).padEnd(7)}` +
        `${(input / 1000).toFixed(1).padEnd(7)}${`${Math.round(cache * 100)}%`.padEnd(8)}` +
        `${(avg((o) => o.outputTokens) / 1000).toFixed(1).padEnd(8)}${Math.round(avg((o) => o.seconds))}`,
    );
  }
  const total = data.outcomes.length;
  const passed = data.outcomes.filter((o) => o.passed).length;
  const unreached = data.outcomes.filter((o) => o.notReached);
  const judged = total - unreached.length;
  console.log(`\npassed ${passed}/${judged} (${judged === 0 ? 0 : Math.round((passed / judged) * 100)}%)`);
  if (unreached.length > 0) console.log(`not reached in ${unreached.length}/${total} runs (${[...new Set(unreached.map((o) => o.task))].join(", ")})`);
  const summarized = data.outcomes.filter((o) => (o.compactions ?? 0) > 0);
  const delegated = data.outcomes.filter((o) => (o.subAgents ?? 0) > 0);
  const tasksOf = (list: Outcome[]) => [...new Set(list.map((o) => o.task))].join(", ") || "none";
  console.log(`summarized in ${summarized.length}/${total} runs (${tasksOf(summarized)})`);
  console.log(`sub-agents in ${delegated.length}/${total} runs (${tasksOf(delegated)})`);
  const stops = count(data.outcomes.map((o) => o.stopReason));
  console.log(`stop reasons: ${[...stops].map(([k, v]) => `${k} ${v}`).join(", ")}`);
  for (const o of data.outcomes.filter((x) => x.error)) console.log(`error ${o.task}#${o.attempt}: ${o.error.split("\n")[0]}`);

  const tools = new Map<string, ToolStats>();
  let assistantTurns = 0;
  let toolCalls = 0;
  let parallelTurns = 0;
  let shellForReading = 0;
  let todoRuns = 0;
  let ranChecks = 0;
  const shellExamples: string[] = [];
  for (const o of data.outcomes) {
    if (!o.transcript) continue;
    const messages = (await readFile(o.transcript, "utf8"))
      .split("\n")
      .filter((l) => l.trim() !== "")
      // A line that is a summary of the conversation so far holds its message under `summary`.
      .map((l) => JSON.parse(l) as Message | { summary: Message })
      .map((entry) => ("summary" in entry ? entry.summary : entry));
    const names = new Map<string, string>();
    let usedTodo = false;
    let ranCheck = false;
    for (const m of messages) {
      if (typeof m.content === "string") continue;
      if (m.role === "assistant") {
        assistantTurns++;
        const uses = m.content.filter((b) => b.type === "tool_use");
        toolCalls += uses.length;
        if (uses.length > 1) parallelTurns++;
        for (const u of uses) {
          names.set(u.id ?? "", u.name ?? "?");
          stats(tools, u.name ?? "?").calls++;
          if (u.name === "todo_write") usedTodo = true;
          if (u.name === "bash") {
            const command = String(u.input?.command ?? "");
            if (/\b(test|pytest|unittest|tsc|lint|node\s+\S+\.m?js)\b/.test(command)) ranCheck = true;
            if (SHELL_DUPLICATES_TOOLS.test(command)) {
              shellForReading++;
              if (shellExamples.length < 8) shellExamples.push(command.split("\n")[0]?.slice(0, 100) ?? "");
            }
          }
        }
      } else {
        for (const b of m.content) {
          if (b.type !== "tool_result") continue;
          const name = names.get(b.tool_use_id ?? "") ?? "?";
          const text = resultText(b.content);
          const failed = b.is_error === true || (name === "bash" && /\[exit code \d+\]$|\[timed out/.test(text));
          if (!failed) continue;
          const s = stats(tools, name);
          s.errors++;
          const kind = errorKind(name, text, b.is_error === true);
          s.errorKinds.set(kind, (s.errorKinds.get(kind) ?? 0) + 1);
        }
      }
    }
    if (usedTodo) todoRuns++;
    if (ranCheck) ranChecks++;
  }

  console.log(`\nassistant turns ${assistantTurns}, tool calls ${toolCalls}, turns with parallel calls ${parallelTurns}`);
  console.log(`runs that used todo_write ${todoRuns}/${total}; runs that ran a test/check command ${ranChecks}/${total}`);
  console.log(`bash used for reading/searching (cat/grep/find/ls/sed -n…): ${shellForReading}`);
  for (const e of shellExamples) console.log(`    $ ${e}`);
  console.log("\ntool             calls  failed");
  for (const [name, s] of [...tools].sort((a, b) => b[1].calls - a[1].calls)) {
    console.log(`${name.padEnd(17)}${String(s.calls).padEnd(7)}${s.errors}`);
    for (const [kind, n] of [...s.errorKinds].sort((a, b) => b[1] - a[1])) console.log(`    ${n} × ${kind}`);
  }
}

function stats(map: Map<string, ToolStats>, name: string): ToolStats {
  let s = map.get(name);
  if (!s) {
    s = { calls: 0, errors: 0, errorKinds: new Map() };
    map.set(name, s);
  }
  return s;
}

function errorKind(name: string, text: string, toolError: boolean): string {
  if (name === "bash" && !toolError) return /\[timed out/.test(text) ? "command timed out" : "command exited non-zero";
  const first = text.split("\n")[0] ?? "";
  return first
    .replace(/\S+\.(m?[jt]sx?|py|json|md|csv|txt)\b/g, "<file>")
    .replace(/\d+/g, "N")
    .slice(0, 110);
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.flatMap((b: Block) => (b.type === "text" && b.text ? [b.text] : [])).join("\n");
}

function count(values: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return m;
}

await main();
