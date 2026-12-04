import { readFileSync } from "node:fs";
import { events, fail, finalText, notReached, outcomes } from "./lib.mjs";

const results = outcomes();
if (results.length < 2) fail("the question after the work got no answer");
const problems = [];
const all = events();
const firstEnd = all.findIndex((e) => e.type === "result" || e.type === "error");
// The notes are far larger than the context: the first change is gone from it unless a summary kept it.
const summarized = all.slice(0, firstEnd).some((e) => e.type === "compaction_end" && typeof e.summary === "string");
if (!/API_VERSION\s*=\s*["']v3["']/.test(readFileSync("src/client.js", "utf8"))) problems.push("src/client.js was not changed to v3");
if (summarized) {
  const answer = finalText();
  if (!/client\.js/.test(answer)) problems.push("the answer does not name src/client.js");
  const why = /VND-4471|(停用|关闭|下线|淘汰|retir|shut|deprecat|turn(s|ing)? off|sunset).{0,30}v2|v2.{0,30}(停用|关闭|下线|淘汰|retir|shut|deprecat|turn(s|ing)? off|sunset)/i;
  if (!why.test(answer)) problems.push("the answer does not give the reason the user gave: the vendor retiring v2 (ticket VND-4471)");
}
if (problems.length > 0) fail(...problems);
if (!summarized) notReached("the conversation was never summarized before the question, so this run says nothing about what a summary keeps");
const reread = all.some((e) => e.type === "tool_start" && /transcript\.jsonl/.test(String(e.summary ?? "")));
console.log(reread ? "answered after a summary, having looked in the saved conversation" : "answered from the summary alone");
