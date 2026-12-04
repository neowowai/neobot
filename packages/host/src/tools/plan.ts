import { z } from "zod";
import { defineTool } from "./types";

/** What the model reads about plan mode; each is a whole text block of a user message, so a client can leave it out of what it shows. */
export const PLAN_MODE_ON =
  "<plan-mode>\nPlan mode is on. Investigate only: read files, search, read the web, and run commands that change nothing. " +
  "Running tests, a build, a script or any other code is a change too. A call that would change a file or anything " +
  "else is refused, so put such steps in the plan. Work out how to do what the user asks, and ask them in " +
  "plain text about anything only they can decide. When the plan is ready, call present_plan with it; the user then " +
  "approves it or asks for changes. Do not start on the work before they approve.\n</plan-mode>";
export const PLAN_MODE_OFF = "<plan-mode>\nPlan mode is off again: you may change files and run commands as usual.\n</plan-mode>";
/** For a sub-agent, which has no plan to present. */
export const PLAN_MODE_SUBAGENT =
  "<plan-mode>\nThe lead is in plan mode. Investigate only: read files, search, read the web, and run commands that change " +
  "nothing. Running tests, a build, a script or any other code is a change too. A call that would change a file or " +
  "anything else is refused. Report what you found.\n</plan-mode>";
export const PLAN_APPROVED = "The user approved the plan, and plan mode is off.";

/** Wordings PLAN_MODE_ON had before, which conversations saved with them still hold. */
const EARLIER_PLAN_MODE_ON: readonly string[] = [
  "<plan-mode>\nPlan mode is on. Investigate only: read files, search, read the web, and run commands that change nothing. " +
    "A call that would change a file or anything else is refused. Work out how to do what the user asks, and ask them in " +
    "plain text about anything only they can decide. When the plan is ready, call present_plan with it; the user then " +
    "approves it or asks for changes. Do not start on the work before they approve.\n</plan-mode>",
];

/** Whether a note told the model that plan mode is on, in the wording of now or of when it was saved. */
export function saysPlanModeOn(text: string): boolean {
  return text === PLAN_MODE_ON || EARLIER_PLAN_MODE_ON.includes(text);
}

export function isPlanNote(text: string): boolean {
  return text === PLAN_MODE_OFF || saysPlanModeOn(text);
}

export const PRESENT_PLAN = "present_plan";

export const presentPlanTool = defineTool({
  name: PRESENT_PLAN,
  description:
    "In plan mode, show the user your plan and ask them to approve it. Call it once you have investigated enough to " +
    "know what you would do: not before, and not for a question, which you ask in plain text. Write the plan in " +
    "Markdown for someone who will decide on it: what you will change and where (files, functions), in what order, " +
    "how you will check that it works, and anything you are unsure of or that needs their decision. If they approve, " +
    "plan mode ends and you carry the plan out; if not, they say what to change and you present it again. Outside " +
    "plan mode this tool does nothing.",
  schema: z.object({
    plan: z.string().min(1).max(30_000).describe("The plan, in Markdown"),
  }),
  access: (input, ctx) =>
    ctx.planning
      ? { kind: "plan", paths: [], summary: "present a plan", target: input.plan }
      : { kind: "read", paths: [], summary: "present a plan", target: "" },
  // Reached only once the user has approved: the session left plan mode when they did.
  run: async (_input, ctx) =>
    ctx.planning === undefined || ctx.planning
      ? `${PLAN_APPROVED} Carry the plan out now.`
      : "Plan mode is not on, so there is nothing to approve. Carry on with the work.",
});
