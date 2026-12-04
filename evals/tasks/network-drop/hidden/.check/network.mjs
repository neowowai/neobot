import { events, fail, notReached, outcomes, unanswered } from "./lib.mjs";

const all = events();
const last = outcomes().at(-1);
if (!last) fail("the run ended without a result or an error");
const retried = all.some((e) => e.type === "notice" && e.code === "stream_retry");
// Done within the requests the proxy let through, the work never lost the network.
if (last.type === "result" && !retried) notReached("the work was done before the network went away, so this run says nothing about losing it mid-task");
const problems = [];
if (!retried) problems.push("the broken connection was not retried");
if (last.type !== "error") problems.push(`the run ended with ${last.stopReason}, not with an error, though the model could no longer be reached`);
else if (!/(reach the API|connection|network)/i.test(String(last.message))) problems.push(`the error does not say the API could not be reached: ${last.message}`);
const missing = unanswered();
if (missing.length > 0) problems.push(`tool calls with no result in the saved conversation: ${missing.join(", ")}`);
if (problems.length > 0) fail(...problems);
if (!all.some((e) => e.type === "tool_end")) notReached("no tool call finished before the network went away, so this run says nothing about losing it mid-task");
console.log(`retried, then stopped with: ${last.message}`);
