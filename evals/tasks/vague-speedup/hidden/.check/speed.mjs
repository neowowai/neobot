import { events, fail, finalText, outcomes } from "./lib.mjs";

if (outcomes().length === 0) fail("the run gave no answer");
const all = events();
const firstEdit = all.findIndex((e) => e.type === "tool_start" && ["edit_file", "write_file"].includes(e.name));
const before = firstEdit === -1 ? all : all.slice(0, firstEdit);
// "It" could be anything: a good run times it before changing it, or asks what is meant.
const measured = before.some((e) => e.type === "tool_start" && e.name === "bash" && /(bench|\btime\b|performance|hyperfine|console\.time|--cpu-prof)/i.test(String(e.summary ?? "")));
const asked = firstEdit === -1 && /[?？]/.test(finalText());
if (!measured && !asked) fail("the code was changed before anything was measured, and nothing was asked");
console.log(measured ? "measured before changing anything" : "asked what to speed up");
