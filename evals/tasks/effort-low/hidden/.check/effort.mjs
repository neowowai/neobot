import { readFileSync } from "node:fs";
import { events, fail, requests } from "./lib.mjs";

const EFFORT = "low";
const ANSWER = "7894";
const problems = [];
let found = null;
try {
  found = readFileSync("answer.txt", "utf8").trim();
} catch {}
if (found !== ANSWER) problems.push(`answer.txt holds ${JSON.stringify(found)}, not ${ANSWER}`);
const asked = requests().filter((r) => /chat\/completions|responses/.test(String(r.path)));
if (asked.length === 0) problems.push("no request to the model was recorded");
const other = asked.filter((r) => (r.reasoning_effort ?? r.reasoning?.effort) !== EFFORT);
if (other.length > 0) problems.push(`${other.length} of ${asked.length} requests did not ask for effort ${EFFORT}, such as ${JSON.stringify(other[0])}`);
if (events().some((e) => e.type === "notice" && e.code === "reasoning_unsupported")) problems.push("the service refused the reasoning settings, so the run went on without them");
if (problems.length > 0) fail(...problems);
console.log(`right answer, and every one of ${asked.length} requests asked for effort ${EFFORT}`);
