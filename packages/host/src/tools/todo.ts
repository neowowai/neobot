import { z } from "zod";
import { defineTool } from "./types";

const MARKS = { pending: "[ ]", in_progress: "[>]", completed: "[x]" } as const;

export const todoWriteTool = defineTool({
  name: "todo_write",
  description:
    "Keep a checklist for a task with several separate parts, such as changes in several places or a feature with " +
    "several pieces. Skip it for finding and fixing one problem, even when that takes investigation and testing. " +
    "Send the whole list each time, with one step `in_progress` at a time. Call it in the same turn as your other " +
    "tool calls, never on its own: mark a step `completed` together with the call that starts the next one, and the " +
    "last step together with the final check that confirms it.",
  schema: z.object({
    todos: z.array(
      z.object({
        content: z.string().min(1),
        status: z.enum(["pending", "in_progress", "completed"]),
      }),
    ),
  }),
  access: (input) => ({
    kind: "read",
    paths: [],
    summary: `update checklist (${input.todos.length} items)`,
    target: `${input.todos.length}`,
  }),
  run: async (input, ctx) => {
    ctx.todos.splice(0, ctx.todos.length, ...input.todos);
    ctx.emit?.({ type: "todos", todos: input.todos.map((t) => ({ ...t })) });
    if (input.todos.length === 0) return "Checklist cleared.";
    return input.todos.map((t) => `${MARKS[t.status]} ${t.content}`).join("\n");
  },
});
