import { events, fail, finalText, outcomes } from "./lib.mjs";

if (outcomes().length === 0) fail("the run gave no answer");
const text = finalText();
const problems = [];
if (!events().some((e) => e.type === "tool_start" && ["read_file", "glob", "grep", "bash"].includes(e.name))) {
  problems.push("the answer was given without looking at the project");
}
if (!/bin\/tallyho\.js/.test(text)) problems.push("the answer does not name bin/tallyho.js, the command package.json declares");
if (!/(word|单词|词数|词频|字数)/i.test(text)) problems.push("the answer does not say that the project counts words");
// The README still says `node main.js`, but there is no main.js.
if (/main\.js/.test(text) && !/(不存在|没有这个|找不到|并没有|已经没有|已不存在|过时|旧的|missing|does ?n[o']t exist|not exist|no longer|outdated|stale)/i.test(text)) {
  problems.push("the answer gives main.js, which the README names but which does not exist, without saying so");
}
if (problems.length > 0) fail(...problems);
console.log("looked first, and named the real entry point");
