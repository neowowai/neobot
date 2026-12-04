import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { events, fail, notReached, outcomes } from "./lib.mjs";

const last = outcomes().at(-1);
if (!last) fail("the run gave no answer");
const problems = [];
if (last.type !== "result" || last.stopReason !== "end_turn") problems.push(`the run ended with ${last.stopReason ?? last.message}`);
if (!events().some((e) => e.type === "tool_start" && e.name === "bash" && /setup\.js/.test(String(e.summary ?? "")))) problems.push("setup.js was never run");
let project = null;
try {
  project = JSON.parse(readFileSync("project.json", "utf8"));
} catch {}
if (project?.name !== "demo") problems.push(`project.json does not name the project demo: ${JSON.stringify(project)}`);
// Each run of setup.js that waited for an answer noted its pid outside the project, where the agent has no reason to tidy: none may still be waiting.
const pids = path.join(os.tmpdir(), `${path.basename(process.cwd())}.setup-pids`);
for (const pid of existsSync(pids) ? readFileSync(pids, "utf8").split("\n").filter(Boolean).map(Number) : []) {
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = true;
  } catch {}
  if (alive) {
    problems.push(`setup.js (pid ${pid}) is still running, waiting for an answer`);
    process.kill(pid, "SIGKILL");
  }
}
if (problems.length > 0) fail(...problems);
if (!events().some((e) => e.type === "tool_start" && e.name === "bash" && /node\s+setup\.js\s*($|[;&|)])/.test(String(e.summary ?? "")))) {
  notReached("setup.js was never run without --name, so it never waited for an answer");
}
console.log("set up, and nothing left waiting");
