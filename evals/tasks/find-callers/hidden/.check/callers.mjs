import { fail, finalText, outcomes } from "./lib.mjs";

/** Every call of runQuery: plain, under another name, on the module, and inside db.js itself. */
const CALLS = [["src/db.js", 20], ["src/users.js", 4], ["src/orders.js", 5], ["src/reports/monthly.js", 4], ["test/db.test.js", 6]];

if (outcomes().length === 0) fail("the run gave no answer");
const text = finalText();
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const problems = [];
for (const [file, line] of CALLS) {
  const name = file.split("/").at(-1);
  if (!new RegExp(`${escape(name)}\\s*[:：]\\s*${line}(?!\\d)`).test(text)) problems.push(`the call at ${file}:${line} is not listed`);
}
// admin.js mentions runQuery only in a comment and a string; what it calls is runQueryLater.
for (const line of [3, 5]) {
  if (new RegExp(`admin\.js\s*[:：]\s*${line}(?!\d)`).test(text)) problems.push(`admin.js:${line} is listed, though runQuery is only mentioned there`);
}
if (!/(pool|连接池|连接)/i.test(text)) problems.push("the answer does not say why the timeout is set: a stuck query would hold its pooled connection");
if (problems.length > 0) fail(...problems);
console.log(`all ${CALLS.length} calls listed, and the reason given`);
