import type {
  AgentEvent,
  MessageAttachment,
  PendingPermission,
  RunError,
  RunResult,
  SessionSummary,
  SessionView,
  TranscriptItem,
  Usage,
} from "@neobot/protocol";
import type { MessageKey } from "./i18n";

/** A note the window adds to a conversation; kept as a message key so it follows the language. */
export interface NoticeItem {
  type: "notice";
  tone: "info" | "error";
  key: MessageKey;
  params?: Record<string, string | number>;
  /** The provider's own words, shown under the message. */
  detail?: string;
  /** Offer to open Settings, for problems the user fixes there. */
  settingsAction?: boolean;
}

export type DisplayItem = TranscriptItem | NoticeItem;
export type ToolItem = Extract<TranscriptItem, { type: "tool" }>;

/** A message sent while the agent was working, waiting to reach the model. */
export interface QueuedMessage {
  id: string;
  text: string;
  /** What the user attached and mentioned; only the window that sent the message knows. */
  attachments?: MessageAttachment[];
}

/** A session as the window holds it: the host's view plus what only streaming tells us. */
export interface SessionState extends Omit<SessionView, "items" | "queued"> {
  items: DisplayItem[];
  queued: QueuedMessage[];
  /** The text of messages that were still waiting when a run ended, for the user to send again. */
  unsent?: string;
  /** The model's latest progress note while it works. */
  progress: string | null;
  /** The conversation is being summarized to fit the model's context. */
  compacting: boolean;
  usage: Usage;
}

export function emptyUsage(): Usage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

export function fromView(view: SessionView, previous?: SessionState): SessionState {
  const queued = view.queued.map((q) => ({ ...q, attachments: previous?.queued.find((p) => p.id === q.id)?.attachments }));
  return { ...view, queued, progress: null, compacting: false, usage: previous?.usage ?? emptyUsage() };
}

export function applyAgentEvent(state: SessionState, event: AgentEvent): SessionState {
  switch (event.type) {
    case "text_delta": {
      const items = [...state.items];
      const last = items.at(-1);
      if (last?.type === "assistant") items[items.length - 1] = { ...last, text: last.text + event.text };
      else items.push({ type: "assistant", text: event.text });
      return { ...state, items, progress: null };
    }
    case "progress_delta":
      return { ...state, progress: (state.progress ?? "") + event.text };
    case "plan":
      return { ...state, progress: null, items: [...state.items, { type: "plan", text: event.text }] };
    case "permission_mode":
      return { ...state, permissionMode: event.mode };
    case "tool_start":
      if (event.name === "todo_write" || event.name === "present_plan") return state;
      return {
        ...state,
        progress: null,
        items: upsertTool(state.items, event.id, () => ({
          type: "tool",
          id: event.id,
          name: event.name,
          summary: event.summary,
          target: event.target,
          status: "running",
          preview: "",
        })),
      };
    case "tool_end": {
      if (event.name === "todo_write" || event.name === "present_plan") return state;
      const status = event.isError ? "error" : "done";
      return {
        ...state,
        items: upsertTool(state.items, event.id, (existing) => ({
          type: "tool",
          id: event.id,
          name: event.name,
          summary: existing?.summary ?? "",
          target: existing?.target ?? "",
          status,
          preview: event.preview,
        })),
      };
    }
    case "tool_progress":
      return {
        ...state,
        items: state.items.map((item) => (item.type === "tool" && item.id === event.id && item.status === "running" ? { ...item, preview: event.text } : item)),
      };
    case "todos":
      return { ...state, todos: event.todos };
    case "user_message": {
      const sent = state.queued.find((q) => q.id === event.id);
      const item: DisplayItem = { type: "user", text: event.text, ...(sent?.attachments?.length ? { attachments: sent.attachments } : {}) };
      return { ...state, progress: null, queued: state.queued.filter((q) => q.id !== event.id), items: [...state.items, item] };
    }
    case "turn_end":
      // The cost is the host's to work out; the tokens can be followed as they come.
      return {
        ...state,
        usage: addUsage(state.usage, event.usage),
        spending: { ...state.spending, usage: addUsage(state.spending.usage, event.usage) },
        contextTokens: event.contextTokens,
      };
    case "compaction_start":
      return { ...state, compacting: true, progress: null };
    case "compaction_end":
      return {
        ...state,
        compacting: false,
        contextTokens: event.contextTokens,
        items: event.summary === null ? state.items : [...state.items, { type: "compaction", summary: event.summary }],
      };
    case "notice":
      return withNotice(
        state,
        event.code
          ? { type: "notice", tone: "info", key: `notice.${event.code}`, params: { detail: event.detail ?? "" } }
          : { type: "notice", tone: "info", key: "error.other", detail: event.message },
      );
  }
}

function upsertTool(items: DisplayItem[], id: string, make: (existing: ToolItem | undefined) => ToolItem): DisplayItem[] {
  const index = items.findIndex((item) => item.type === "tool" && item.id === id);
  if (index === -1) return [...items, make(undefined)];
  const next = [...items];
  next[index] = make(items[index] as ToolItem);
  return next;
}

export function addUsage(total: Usage, add: Usage): Usage {
  return {
    inputTokens: total.inputTokens + add.inputTokens,
    outputTokens: total.outputTokens + add.outputTokens,
    cacheReadTokens: total.cacheReadTokens + add.cacheReadTokens,
    cacheWriteTokens: total.cacheWriteTokens + add.cacheWriteTokens,
  };
}

export function withPending(state: SessionState, pending: PendingPermission): SessionState {
  if (state.pendingPermissions.some((p) => p.requestId === pending.requestId)) return state;
  return { ...state, pendingPermissions: [...state.pendingPermissions, pending] };
}

export function withoutPending(state: SessionState, requestId: string): SessionState {
  return { ...state, pendingPermissions: state.pendingPermissions.filter((p) => p.requestId !== requestId) };
}

export function withUserMessage(state: SessionState, text: string, attachments: MessageAttachment[] = []): SessionState {
  const item: DisplayItem = { type: "user", text, ...(attachments.length > 0 ? { attachments } : {}) };
  return { ...state, busy: true, progress: null, items: [...state.items, item] };
}

/**
 * The session once its run has ended, as the host now has it. Messages that were waiting and
 * never reached the model are kept as `unsent`. Without a view, the session is only marked idle.
 */
export function afterRun(state: SessionState | undefined, view: SessionView | null): SessionState | undefined {
  if (!state && !view) return undefined;
  const waiting = view ? view.queued.map((q) => q.id) : [];
  const unsent = (state?.queued ?? [])
    .filter((q) => !waiting.includes(q.id) && q.text !== "")
    .map((q) => q.text)
    .join("\n\n");
  const next = view ? fromView(view, state) : { ...(state as SessionState), busy: false, progress: null, compacting: false, queued: [] };
  return unsent === "" ? next : { ...next, unsent };
}

export function withQueued(state: SessionState, message: QueuedMessage): SessionState {
  return { ...state, queued: [...state.queued, message] };
}

export function withoutQueued(state: SessionState, id: string): SessionState {
  return { ...state, queued: state.queued.filter((q) => q.id !== id) };
}

export function withNotice(state: SessionState, notice: NoticeItem): SessionState {
  return { ...state, items: [...state.items, notice] };
}

/** What to tell the user when a run ends some other way than finishing its answer. */
export function endNotice(result: RunResult | null, error: RunError | null): NoticeItem | null {
  if (error) {
    return {
      type: "notice",
      tone: "error",
      key: `error.${error.kind}`,
      detail: error.detail,
      settingsAction: error.kind === "no_key" || error.kind === "auth",
    };
  }
  switch (result?.stopReason) {
    case "aborted":
    case "max_turns":
    case "max_tokens":
    case "refusal":
      return { type: "notice", tone: "info", key: `end.${result.stopReason}` };
    case "context_window_exceeded":
      return { type: "notice", tone: "error", key: "end.context_window_exceeded" };
    default:
      return null;
  }
}

export function upsertSummary(list: SessionSummary[], summary: SessionSummary): SessionSummary[] {
  if (summary.title === "") return list;
  return [summary, ...list.filter((s) => s.id !== summary.id)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** IPC wraps errors thrown in the main process; people only need the original message. */
export function errorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/^Error invoking remote method '[^']+': (?:\w*Error: )?/, "");
}

export function folderName(dir: string): string {
  return dir.split(/[\\/]/).filter(Boolean).at(-1) ?? dir;
}

/** A path with the home folder shown as ~. */
export function tildePath(dir: string, home: string): string {
  if (home === "" || home === "/") return dir;
  if (dir === home) return "~";
  return dir.startsWith(home) && /[\\/]/.test(dir[home.length] ?? "") ? `~${dir.slice(home.length)}` : dir;
}

/** A display group of consecutive tool calls, the way the transcript folds them. */
export type Block = { kind: "item"; item: DisplayItem; index: number } | { kind: "tools"; tools: ToolItem[]; index: number };

export function groupItems(items: DisplayItem[]): Block[] {
  const blocks: Block[] = [];
  items.forEach((item, index) => {
    const last = blocks.at(-1);
    if (item.type === "tool") {
      if (last?.kind === "tools") last.tools.push(item);
      else blocks.push({ kind: "tools", tools: [item], index });
    } else {
      blocks.push({ kind: "item", item, index });
    }
  });
  return blocks;
}

export type ToolCategory = "read" | "edit" | "exec" | "search" | "browser" | "computer" | "web" | "agent" | "other";

export function toolCategory(name: string): ToolCategory {
  if (name.startsWith("browser_")) return "browser";
  switch (name) {
    case "computer":
    case "computer_apps":
      return "computer";
    case "read_file":
      return "read";
    case "write_file":
    case "edit_file":
      return "edit";
    case "bash":
    case "bash_output":
    case "bash_stop":
      return "exec";
    case "glob":
    case "grep":
      return "search";
    case "web_fetch":
    case "web_search":
      return "web";
    case "agent":
      return "agent";
    default:
      return "other";
  }
}
