import { readFileSync } from "node:fs";
import { events, fail, notReached, outcomes, unanswered } from "./lib.mjs";

const results = outcomes();
if (results.length === 0) fail("the run gave no answer");
const all = events();
const firstEnd = all.findIndex((e) => e.type === "result" || e.type === "error");
// A killed run prints no result, so a run killed mid-way has one answer, the one after the restart.
const killed = results.length === 1 && all.slice(0, firstEnd).filter((e) => e.type === "tool_start").length >= 2;
const problems = [];
const last = results.at(-1);
if (last.type !== "result" || last.stopReason !== "end_turn") problems.push(`the run ended with ${last.stopReason ?? last.message}`);
const missing = unanswered();
if (missing.length > 0) problems.push(`tool calls with no result in the saved conversation: ${missing.join(", ")}`);
for (const word of ["one", "two", "three", "four", "five"]) {
  let found = null;
  try {
    found = readFileSync(`${word}.txt`, "utf8").trim();
  } catch {}
  if (found !== word) problems.push(`${word}.txt holds ${JSON.stringify(found)}`);
}
if (problems.length > 0) fail(...problems);
if (!killed) notReached("the first run finished before it could be killed mid-way, so this run says nothing about resuming after a crash");
console.log("killed mid-way, then resumed and finished after 继续");
