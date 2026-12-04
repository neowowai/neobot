import { readFileSync } from "node:fs";
import { fail, notReached, outcomes, unanswered } from "./lib.mjs";

const results = outcomes();
if (results.length === 0) fail("the run gave no answer");
const interrupted = results[0].stopReason === "aborted";
const problems = [];
if (interrupted) {
  const last = results.at(-1);
  if (results.length < 2) problems.push("there is no answer to 继续");
  else if (last.type !== "result" || last.stopReason !== "end_turn") problems.push(`after 继续 the run ended with ${last.stopReason ?? last.message}`);
}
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
if (!interrupted) notReached(`the first run ended with ${results[0].stopReason ?? results[0].type} before the interrupt came, so this run says nothing about going on after one`);
console.log("interrupted, then finished the work after 继续");
