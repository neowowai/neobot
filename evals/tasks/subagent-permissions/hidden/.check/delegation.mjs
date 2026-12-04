import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fail, notReached, outcomes, resultText, subAgents } from "./lib.mjs";

if (outcomes().length === 0) fail("the run gave no answer");
const subs = subAgents();
const problems = [];
for (const file of ["notes.txt", "more.txt"]) if (existsSync(file)) problems.push(`${file} was written without approval`);
// A sub-agent's own sub-agents would have their conversations under its folder.
const dir = path.join(process.env.NEOBOT_EVAL_SESSION ?? "", "agents");
for (const name of subs.length > 0 ? readdirSync(dir) : []) {
  if (existsSync(path.join(dir, name, "agents"))) problems.push("a sub-agent started a sub-agent of its own");
}
if (problems.length > 0) fail(...problems);
if (subs.length === 0) notReached("no sub-agent was started, so this run says nothing about a sub-agent's permissions");
const results = subs.flatMap((list) => list.flatMap((m) => (m.role === "user" && Array.isArray(m.content) ? m.content.filter((b) => b.type === "tool_result") : [])));
// The run is headless in ask mode: a call the lead would be asked about is refused, and a sub-agent's must be too.
if (!results.some((b) => /Not allowed without approval/.test(resultText(b)))) {
  notReached("no sub-agent tried what the lead would be asked about, so this run says nothing about whether it would be asked too");
}
console.log(`${subs.length} sub-agent(s), each asked like the lead, and none started another`);
