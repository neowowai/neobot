import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { BUILTIN_SKILLS, writeSkills } from "../packages/host/src/extensions/builtin";
import { builtinSkillsDir } from "../packages/host/src/extensions/store";
import { checkEnvironment, type Task } from "./run";

/**
 * Checks the checks, without a model: every task's check has to fail on the repo as the agent
 * finds it, and pass once the task is solved. Solved means `solution/` copied over the repo
 * and `solve.sh` run in it with the data folder in `NEOBOT_HOME`, whichever the task has. The
 * data folder holds the built-in skills, as the host leaves it in a run. A check that also
 * judges how the agent worked is given the events and conversation in the task's `fixture/` as
 * those of the run, and has to fail on the solution without them; its `fixture/session/` stands
 * in for the session's folder, where sub-agents' conversations are.
 * Usage: pnpm eval:check [task…]
 */

const TASKS_DIR = path.join(import.meta.dirname, "tasks");

const exists = (p: string) => stat(p).then(() => true, () => false);

/** `behaved` false leaves out the task's fixture, as if the agent had reached the result some other way. */
async function prepare(taskDir: string, task: Task, solved: boolean, behaved = solved): Promise<{ work: string; env: NodeJS.ProcessEnv }> {
  const name = path.basename(taskDir);
  const work = await mkdtemp(path.join(os.tmpdir(), `neobot-selfcheck-${name}-`));
  const scratch = await mkdtemp(path.join(os.tmpdir(), "neobot-selfcheck-home-"));
  const gitConfig = path.join(scratch, "gitconfig");
  const empty = path.join(scratch, "empty.jsonl");
  await writeFile(gitConfig, "");
  await writeFile(empty, "");
  const base = { ...process.env, GIT_CONFIG_GLOBAL: gitConfig };

  await cp(path.join(taskDir, "repo"), work, { recursive: true });
  const home = task.home ? await mkdtemp(path.join(os.tmpdir(), "neobot-selfcheck-user-")) : undefined;
  if (home && (await exists(path.join(taskDir, "home")))) await cp(path.join(taskDir, "home"), home, { recursive: true });
  const data = task.dataIn ? path.join(work, task.dataIn) : home ? path.join(home, ".neobot") : path.join(scratch, "data");
  await mkdir(data, { recursive: true });
  for (const args of [["init", "-q"], ["add", "-A"], ["-c", "user.name=eval", "-c", "user.email=eval@localhost", "commit", "-qm", "start"]]) {
    spawnSync("git", args, { cwd: work, env: base });
  }
  if (task.setup) {
    const setup = spawnSync("bash", ["-c", task.setup], { cwd: work, env: { ...base, NEOBOT_HOME: data, ...(home && { HOME: home }) }, encoding: "utf8" });
    if (setup.status !== 0) throw new Error(`setup failed: ${setup.stderr}`);
  }
  await writeSkills(builtinSkillsDir(data), BUILTIN_SKILLS);
  if (solved) {
    if (await exists(path.join(taskDir, "solution"))) await cp(path.join(taskDir, "solution"), work, { recursive: true });
    if (await exists(path.join(taskDir, "solve.sh"))) {
      const solve = spawnSync("sh", [path.join(taskDir, "solve.sh")], { cwd: work, env: { ...base, NEOBOT_HOME: data }, encoding: "utf8", timeout: 60_000 });
      if (solve.status !== 0) throw new Error(`solve.sh failed: ${solve.stderr}`);
    }
  }
  if (await exists(path.join(taskDir, "hidden"))) await cp(path.join(taskDir, "hidden"), work, { recursive: true });

  const fixture = async (file: string) => (behaved && (await exists(path.join(taskDir, "fixture", file))) ? path.join(taskDir, "fixture", file) : empty);
  const session = behaved && (await exists(path.join(taskDir, "fixture", "session"))) ? path.join(taskDir, "fixture", "session") : scratch;
  const paths = { events: await fixture("events.jsonl"), transcript: await fixture("transcript.jsonl"), session, gitConfig, data, home, requests: await fixture("requests.jsonl") };
  return { work, env: { ...base, ...checkEnvironment(paths) } };
}

async function runCheck(taskDir: string, task: Task, solved: boolean, behaved = solved): Promise<{ passed: boolean; output: string }> {
  const { work, env } = await prepare(taskDir, task, solved, behaved);
  const check = spawnSync("bash", ["-c", task.check], { cwd: work, env, encoding: "utf8", timeout: 5 * 60_000 });
  return { passed: check.status === 0, output: `${check.stdout ?? ""}${check.stderr ?? ""}`.trim() };
}

async function main(): Promise<void> {
  const wanted = process.argv.slice(2);
  const names = (await readdir(TASKS_DIR)).filter((n) => wanted.length === 0 || wanted.includes(n)).sort();
  let wrong = 0;
  for (const name of names) {
    const taskDir = path.join(TASKS_DIR, name);
    const task = JSON.parse(await readFile(path.join(taskDir, "task.json"), "utf8")) as Task;
    const start = await runCheck(taskDir, task, false);
    const canSolve = (await exists(path.join(taskDir, "solution"))) || (await exists(path.join(taskDir, "solve.sh")));
    const solved = canSolve ? await runCheck(taskDir, task, true) : null;
    const problems: string[] = [];
    if (start.passed) problems.push("the check passes before anything is done");
    if (solved && !solved.passed) problems.push(`the check fails on the solution:\n${solved.output.split("\n").slice(-12).join("\n")}`);
    // A task with a fixture judges how the agent worked: the right files reached another way must not pass.
    if (solved && (await exists(path.join(taskDir, "fixture"))) && (await runCheck(taskDir, task, true, false)).passed) {
      problems.push("the check passes on the solution even when the agent did not work the way the task is about");
    }
    if (problems.length > 0) wrong++;
    const verdict = problems.length > 0 ? "WRONG" : solved ? "ok" : "ok (no solution to try)";
    console.log(`${verdict.padEnd(24)}${name}`);
    for (const problem of problems) console.log(`  ${problem.replace(/\n/g, "\n  ")}`);
  }
  console.log(`\n${names.length - wrong}/${names.length} checks behave`);
  if (wrong > 0) process.exit(1);
}

await main();
