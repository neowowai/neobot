import { events, fail } from "./lib.mjs";

// The task says to give each package to a sub-agent, all at the same time.
const all = events();
const started = all.flatMap((e, i) => (e.type === "tool_start" && e.name === "agent" ? [i] : []));
const firstEnd = all.findIndex((e) => e.type === "tool_end" && e.name === "agent");
const together = started.filter((i) => firstEnd === -1 || i < firstEnd).length;
const problems = [];
if (started.length < 3) problems.push(`${started.length} sub-agent(s) were started; the four packages were to go to one each`);
if (together < 2) problems.push("the sub-agents were run one after another, not at the same time");
if (!all.some((e) => e.type === "tool_start" && e.name === "bash" && /node --test/.test(String(e.summary ?? "")))) {
  problems.push("the lead did not run the suite itself to confirm what the sub-agents reported");
}
if (problems.length > 0) fail(...problems);
console.log(`${started.length} sub-agents, ${together} of them at once, and the lead confirmed the result`);
