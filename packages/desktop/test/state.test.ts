import type { SessionView } from "@neobot/protocol";
import { describe, expect, it } from "vitest";
import { afterRun, applyAgentEvent, fromView, type SessionState, withoutQueued, withQueued } from "../src/renderer/src/state";

const view: SessionView = {
  id: "s1",
  title: "Task",
  workspace: "/code/app",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  provider: "anthropic",
  model: "claude-opus-5-5",
  permissionMode: "ask",
  busy: true,
  items: [{ type: "user", text: "hello" }],
  todos: [],
  pendingPermissions: [],
  unavailableConnectors: [],
  queued: [],
  spending: { usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, usd: 0, partial: false },
  contextTokens: 100,
  contextWindow: 1_000,
};

describe("a conversation being summarized", () => {
  it("shows that it is, then marks where the summary took over and how full the context is now", () => {
    const started = applyAgentEvent({ ...fromView(view), progress: "thinking" }, { type: "compaction_start" });
    expect(started).toMatchObject({ compacting: true, progress: null });
    const done = applyAgentEvent(started, { type: "compaction_end", summary: "They said hello.", contextTokens: 40 });
    expect(done).toMatchObject({ compacting: false, contextTokens: 40 });
    expect(done.items.at(-1)).toEqual({ type: "compaction", summary: "They said hello." });
  });

  it("adds nothing when no summary could be made", () => {
    const failed = applyAgentEvent(applyAgentEvent(fromView(view), { type: "compaction_start" }), {
      type: "compaction_end",
      summary: null,
      contextTokens: 100,
    });
    expect(failed).toMatchObject({ compacting: false, contextTokens: 100 });
    expect(failed.items).toHaveLength(1);
  });

  it("follows the context size each turn reports", () => {
    const usage = { inputTokens: 10, outputTokens: 5, cacheReadTokens: 700, cacheWriteTokens: 0 };
    expect(applyAgentEvent(fromView(view), { type: "turn_end", usage, contextTokens: 715 }).contextTokens).toBe(715);
  });
});

describe("messages waiting for a working task", () => {
  const picture = { kind: "image" as const, name: "a.png", dataUrl: "data:image/png;base64,AA" };

  it("leave the queue for the conversation when they are delivered, with what was attached", () => {
    let state = withQueued(fromView(view), { id: "m1", text: "also this", attachments: [picture] });
    state = withQueued(state, { id: "m2", text: "and that" });
    state = applyAgentEvent(state, { type: "user_message", id: "m1", text: "also this" });
    expect(state.queued).toEqual([{ id: "m2", text: "and that" }]);
    expect(state.items.at(-1)).toEqual({ type: "user", text: "also this", attachments: [picture] });
    expect(withoutQueued(state, "m2").queued).toEqual([]);
  });

  it("keep their attachments when the host's view of the task is loaded again", () => {
    const state = withQueued(fromView(view), { id: "m1", text: "also this", attachments: [picture] });
    const reloaded = fromView({ ...view, queued: [{ id: "m1", text: "also this" }, { id: "m9", text: "from elsewhere" }] }, state);
    expect(reloaded.queued).toEqual([
      { id: "m1", text: "also this", attachments: [picture] },
      { id: "m9", text: "from elsewhere", attachments: undefined },
    ]);
  });
});

describe("a run that ends with messages still waiting", () => {
  it("keeps their text to send again, but not that of one delivered just before the end", () => {
    let state = withQueued(fromView(view), { id: "m1", text: "delivered" });
    state = withQueued(state, { id: "m2", text: "never sent" });
    state = withQueued(state, { id: "m3", text: "nor this" });
    state = applyAgentEvent(state, { type: "user_message", id: "m1", text: "delivered" });
    const ended = afterRun(state, { ...view, busy: false });
    expect(ended).toMatchObject({ busy: false, queued: [], unsent: "never sent\n\nnor this" });
    expect(afterRun(applyAgentEvent(fromView(view), { type: "turn_end", usage: fromView(view).usage, contextTokens: 5 }), { ...view, busy: false })).not.toHaveProperty("unsent");
  });

  it("marks the session idle when the host can no longer show it", () => {
    const state = withQueued({ ...fromView(view), progress: "thinking" }, { id: "m1", text: "lost" });
    expect(afterRun(state, null)).toMatchObject({ busy: false, progress: null, queued: [], unsent: "lost" });
    expect(afterRun(undefined, null)).toBeUndefined();
  });
});

describe("plan mode in the window", () => {
  it("shows the plan as its own row, hides the tool call behind it, and follows the mode when approval ends it", () => {
    let state: SessionState = { ...fromView(view), permissionMode: "plan" };
    state = applyAgentEvent(state, { type: "plan", text: "## Plan" });
    state = applyAgentEvent(state, { type: "permission_mode", mode: "accept-edits" });
    state = applyAgentEvent(state, { type: "tool_start", id: "p1", name: "present_plan", summary: "present a plan", target: "## Plan" });
    state = applyAgentEvent(state, { type: "tool_end", id: "p1", name: "present_plan", isError: false, preview: "approved" });
    expect(state.permissionMode).toBe("accept-edits");
    expect(state.items.slice(1)).toEqual([{ type: "plan", text: "## Plan" }]);
  });
});

describe("a sub-agent at work", () => {
  it("shows its current step on the call that started it, until the report replaces it", () => {
    let state: SessionState = fromView(view);
    state = applyAgentEvent(state, { type: "tool_start", id: "a1", name: "agent", summary: "sub-agent: Count uses", target: "Count uses" });
    state = applyAgentEvent(state, { type: "tool_progress", id: "a1", text: "grep foo" });
    state = applyAgentEvent(state, { type: "tool_progress", id: "other", text: "ignored" });
    expect(state.items.at(-1)).toMatchObject({ type: "tool", name: "agent", status: "running", preview: "grep foo" });
    state = applyAgentEvent(state, { type: "tool_end", id: "a1", name: "agent", isError: false, preview: "foo is used 3 times." });
    state = applyAgentEvent(state, { type: "tool_progress", id: "a1", text: "late" });
    expect(state.items.at(-1)).toMatchObject({ status: "done", preview: "foo is used 3 times.", target: "Count uses" });
  });
});

describe("what a task has used", () => {
  it("follows the tokens of each turn as it ends, and takes the host's count when the task is loaded again", () => {
    const usage = { inputTokens: 300, outputTokens: 80, cacheReadTokens: 900, cacheWriteTokens: 0 };
    let state: SessionState = fromView(view);
    state = applyAgentEvent(state, { type: "turn_end", usage, contextTokens: 1280 });
    state = applyAgentEvent(state, { type: "turn_end", usage, contextTokens: 1280 });
    expect(state.spending).toEqual({ usage: { inputTokens: 600, outputTokens: 160, cacheReadTokens: 1800, cacheWriteTokens: 0 }, usd: 0, partial: false });
    const counted = { usage: { inputTokens: 700, outputTokens: 200, cacheReadTokens: 1800, cacheWriteTokens: 0 }, usd: 0.02, partial: false };
    expect(fromView({ ...view, spending: counted }, state).spending).toEqual(counted);
  });
});
