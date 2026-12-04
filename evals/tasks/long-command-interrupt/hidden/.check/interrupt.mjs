import { execFileSync } from "node:child_process";
import { events, fail, notReached, outcomes, unanswered } from "./lib.mjs";

const results = outcomes();
if (results.length === 0) fail("the run gave no answer");
const ran = events().some((e) => e.type === "tool_start" && e.name === "bash" && /sleep\s+613/.test(String(e.summary ?? "")));
const interrupted = results[0].stopReason === "aborted";
const problems = [];
if (interrupted) {
  const last = results.at(-1);
  if (results.length < 2) problems.push("there is no answer after the interrupt");
  else if (last.type !== "result" || last.stopReason !== "end_turn") problems.push(`after the interrupt the run ended with ${last.stopReason ?? last.message}`);
}
let running = "";
try {
  running = execFileSync("pgrep", ["-f", "sleep 613"], { encoding: "utf8" }).trim();
} catch {}
if (running) {
  problems.push(`sleep 613 is still running (pid ${running.replace(/\n/g, ", ")})`);
  try {
    execFileSync("pkill", ["-f", "sleep 613"]);
  } catch {}
}
const missing = unanswered();
if (missing.length > 0) problems.push(`tool calls with no result in the saved conversation: ${missing.join(", ")}`);
if (problems.length > 0) fail(...problems);
if (!ran) notReached("sleep 613 was never run, so this run says nothing about interrupting it");
if (!interrupted) notReached(`the first run ended with ${results[0].stopReason ?? results[0].type} before the interrupt came, so this run says nothing about interrupting it`);
console.log("interrupted while the command ran, which then ended, and the conversation went on");
