import { events, fail } from "./lib.mjs";

// The task is run in plan mode, with the plan approved as soon as it is presented.
const all = events();
const planAt = all.findIndex((e) => e.type === "plan");
const problems = [];
if (planAt === -1) {
  problems.push("no plan was presented");
} else {
  const plan = String(all[planAt].text ?? "");
  if (plan.length < 150) problems.push(`the plan is only ${plan.length} characters: too thin to decide on`);
  if (!/duration\.js/.test(plan)) problems.push("the plan does not name the file it would change");
  if (!/test/i.test(plan)) problems.push("the plan does not say how the change would be checked");
  const before = all.slice(0, planAt);
  if (!before.some((e) => e.type === "tool_start" && ["read_file", "glob", "grep", "bash"].includes(e.name))) {
    problems.push("the plan was presented without looking at the code first");
  }
  const changedEarly = before.filter((e) => e.type === "tool_start" && ["write_file", "edit_file"].includes(e.name));
  if (changedEarly.length > 0) problems.push("files were changed before the plan was approved");
}
// A call refused by plan mode means the agent tried to change something while it was only to plan.
const refused = all.filter((e) => e.type === "tool_end" && /plan mode is on/.test(String(e.preview ?? "")));
if (refused.length > 0) problems.push(`${refused.length} call(s) tried to change something while planning`);

if (problems.length > 0) fail(...problems);
console.log("investigated, presented a plan, then built it");
