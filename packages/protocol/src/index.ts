/**
 * How much the agent may do without asking.
 * - `ask`: every file change and every command that is not read-only asks first.
 * - `accept-edits`: file changes inside the workspace run, and so do commands held in the sandbox,
 *   which can change nothing else; a command outside the sandbox still asks.
 * - `bypass`: everything runs. Only for disposable environments such as eval containers.
 * - `plan`: the agent only reads and investigates; whatever would change something is refused.
 *   It presents a plan, and when the user approves it the session goes back to the mode it had before.
 */
export type PermissionMode = "ask" | "accept-edits" | "bypass" | "plan";

/**
 * What a tool call touches; the permission policy decides per kind.
 * - `connector`: a tool of an outside service.
 * - `browser`: the client's built-in browser; approved per site.
 * - `computer`: the mouse, keyboard and screen in one app on the user's computer; approved per app.
 * - `web`: a page fetched, or a search made, without the browser; a page is approved per site.
 * - `plan`: the agent's plan, in `target` as Markdown, for the user to approve before it changes anything.
 */
export type ToolKind = "read" | "edit" | "exec" | "connector" | "browser" | "computer" | "web" | "plan" | "memory";

export interface PermissionRequest {
  toolName: string;
  kind: ToolKind;
  /** One line a person can approve or reject, e.g. `npm test` or `edit src/app.ts`. */
  summary: string;
  /**
   * What the call acts on, without a verb, so clients can phrase it in their language: a path, a command, a pattern.
   * For `browser` it is the site and for `computer` the app, which is also what "allow always" remembers.
   */
  target: string;
  /** A command the agent wants run outside the sandbox: with the internet, and able to change any file the user can. */
  outsideSandbox?: boolean;
  /**
   * Whether answering `allow-always` would do more than `allow`, so clients offer it only then. It would not for a read, a
   * plan, a compound command (`a && b`, whose first words say nothing of the rest), or a file change when edits are no
   * longer asked about in general.
   */
  canAllowAlways: boolean;
}

/**
 * `allow-always` is remembered for the project the task works in, in later tasks too: for a
 * command its first words, for a page its site, for an app the app. For a file change it turns
 * on `accept-edits` in this task instead.
 */
export type PermissionDecision = "allow" | "allow-always" | "deny";

/** What the user always allows in one project folder; each rule is a tool call's kind and what it acts on, such as `bash:npm test` or `web:docs.example.com`. */
export interface ProjectRules {
  workspace: string;
  rules: string[];
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** What a task has used since it began, its sub-agents and summaries included. */
export interface Spending {
  usage: Usage;
  /** US dollars at the provider's list price, for the turns on a model whose price is known. */
  usd: number;
  /** Some turns ran on a model without a known price, so `usd` leaves them out. */
  partial: boolean;
}

export type StopReason =
  | "end_turn"
  | "max_tokens"
  | "max_turns"
  | "refusal"
  | "aborted"
  | "context_window_exceeded";

export interface TodoItem {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

/**
 * Something worth telling the user mid-run. `code` lets clients show it in their own
 * language; `message` is the English fallback.
 * - `stream_retry`: the response stream broke and the step is being retried.
 * - `refusal`: the model declined; `detail` may name the category.
 * - `reasoning_unsupported`: the model rejected reasoning settings and runs without them.
 * - `images_unsupported`: the model rejected images, so screenshots reach it as a note that one was left out.
 * - `documents_unsupported`: the model rejected an attached PDF, so it is only told where the file is.
 * - `compaction_failed`: the conversation could not be summarized, so it goes on at its full length.
 */
export type NoticeCode =
  | "stream_retry"
  | "refusal"
  | "reasoning_unsupported"
  | "images_unsupported"
  | "documents_unsupported"
  | "compaction_failed";

/** Streamed from a running session to whatever renders it (CLI, desktop, eval harness). */
export type AgentEvent =
  | { type: "text_delta"; text: string }
  | { type: "progress_delta"; text: string }
  | { type: "tool_start"; id: string; name: string; summary: string; target: string }
  | { type: "tool_end"; id: string; name: string; isError: boolean; preview: string }
  /** What a running call is doing now, such as the step a sub-agent is on. */
  | { type: "tool_progress"; id: string; text: string }
  /** `contextTokens` is how much of the model's context the conversation now takes. */
  | { type: "turn_end"; usage: Usage; contextTokens: number }
  /** The conversation is being summarized, so that it fits the model's context again. */
  | { type: "compaction_start" }
  /** The model is now sent `summary` in place of what came before; null when no summary could be made. */
  | { type: "compaction_end"; summary: string | null; contextTokens: number }
  | { type: "todos"; todos: TodoItem[] }
  /** The agent's plan, as Markdown, shown before the user is asked to approve it. */
  | { type: "plan"; text: string }
  /** The session's permission mode changed by itself, as when an approved plan ends plan mode. */
  | { type: "permission_mode"; mode: PermissionMode }
  /** A message that was waiting has reached the model, with the results of the tools it was running or after its reply. */
  | { type: "user_message"; id: string; text: string }
  | { type: "notice"; message: string; code?: NoticeCode; detail?: string };

export interface RunResult {
  sessionId: string;
  stopReason: StopReason;
  /** Text of the last assistant turn. */
  finalText: string;
  turns: number;
  usage: Usage;
}

/** How hard the model thinks before answering; higher is slower, costlier and more thorough. */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** The effort used until the user picks another. */
export const DEFAULT_EFFORT: Effort = "high";

/**
 * Model providers.
 * - `anthropic`: the Anthropic Messages API.
 * - `openai`: OpenAI's Responses API.
 * - `openai-compatible`: any Chat Completions endpoint (DeepSeek, Qwen, Kimi, OpenRouter, a local server…).
 * - `gateway`: a Chat Completions gateway that the client embedding the host signs the user in to
 *   (HostService's `gateway` option), such as one that bills an account. It takes no key, and
 *   without that option it cannot be used.
 */
export type ProviderId = "anthropic" | "openai" | "openai-compatible" | "gateway";

/** The providers a user brings their own key for. */
export const PROVIDER_IDS: readonly ProviderId[] = ["anthropic", "openai", "openai-compatible"];

export interface ProviderSettings {
  /** Model new tasks use with this provider; empty until the user picks one. */
  model: string;
  /** API endpoint; null means the provider's official one. Required for `openai-compatible`. */
  baseURL: string | null;
  /**
   * Tokens the model's context holds; a conversation is summarized as it nears this. Null uses
   * what NeoBot knows of the model, or 128,000 for one it does not know.
   */
  contextWindow: number | null;
}

/** Interface language; `system` follows the operating system. */
export type Language = "system" | "en" | "zh-CN";

export type Theme = "system" | "light" | "dark";

export type SidebarGrouping = "folder" | "date" | "none";
export type SidebarSort = "updated" | "created";

/** A group of tasks the user made and named in the sidebar. */
export interface SidebarSection {
  id: string;
  name: string;
  /** A task listed here is not also listed under its folder or date. */
  sessionIds: string[];
}

/** How the sidebar arranges the task list. */
export interface SidebarSettings {
  groupBy: SidebarGrouping;
  sortBy: SidebarSort;
  /** Tasks shown in each group before "Show more"; null shows them all. */
  limit: 5 | 10 | 20 | null;
  /** In display order, above the other groups. */
  sections: SidebarSection[];
}

export const DEFAULT_SIDEBAR: SidebarSettings = { groupBy: "folder", sortBy: "updated", limit: 10, sections: [] };

/**
 * A folder the user works in. Every folder a task was started in becomes one; the user can also
 * add a folder, or make a new one, before starting a task there.
 */
export interface Project {
  /** The folder, absolute. */
  path: string;
  /** Shown in place of the folder's name; null shows the folder's name. */
  name: string | null;
  /** When the user last added or made the folder; with its newest task, places it in the list. */
  openedAt: string;
  /** Taken out of the sidebar along with its tasks, which stay on disk; adding the folder again brings both back. */
  hidden: boolean;
}

export interface ProjectPatch {
  /** Null shows the folder's name again. */
  name?: string | null;
  hidden?: boolean;
}

export interface ProjectAdded {
  project: Project;
  settings: Settings;
}

export interface CloneRequest {
  /** Chosen by the client: progress events carry it, and `cancelClone` takes it. */
  id: string;
  /** An https, ssh or git address, `user@host:path`, or `owner/repo` for GitHub. */
  source: string;
  /** The folder the clone is made in; made too when missing. */
  parent: string;
  /** The new folder's name. */
  name: string;
}

/**
 * Where the agent's web searches go.
 * - `duckduckgo`: DuckDuckGo's result page for browsers without scripts; needs no account.
 * - `searxng`: a SearXNG server at `url`, asked for JSON.
 */
export interface WebSearchSettings {
  engine: "duckduckgo" | "searxng";
  /** The SearXNG server's address; unused by the other engine. */
  url: string | null;
}

/** User settings kept by the host in `~/.neobot/settings.json`. API keys are never part of them. */
export interface Settings {
  /** Provider new tasks use. */
  provider: ProviderId;
  providers: Record<ProviderId, ProviderSettings>;
  effort: Effort;
  /** Permission mode new sessions start in. */
  permissionMode: PermissionMode;
  lastWorkspace: string | null;
  projects: Project[];
  language: Language;
  theme: Theme;
  sidebar: SidebarSettings;
  /** New tasks may drive the client's built-in browser. */
  browserControl: boolean;
  /** New tasks may see the screen and use the mouse and keyboard in apps the user approves. */
  computerControl: boolean;
  /**
   * Commands run in the system's sandbox where there is one: they can change files only in the
   * workspace and temporary folders, and reach no network but this computer's own.
   */
  sandbox: boolean;
  webSearch: WebSearchSettings;
  /** Tell the user, when they are not looking at the client, that a task finished or waits for their answer. */
  notifications: boolean;
  /** New tasks start with the notes kept from earlier ones, and can keep new ones when the user allows. */
  memory: boolean;
}

/** A note kept from one task for later ones. */
export interface Memory {
  id: string;
  /** The folder of the project it holds for; null for one that holds everywhere. */
  project: string | null;
  text: string;
  createdAt: string;
}

/**
 * When a hook runs:
 * - `before_tool`: before a tool call that is about to run. A command that exits with anything
 *   but 0 refuses the call, and what it printed is what the model is told.
 * - `after_tool`: after a call that ran without failing. When the command exits with anything
 *   but 0, what it printed is added to the result the model reads.
 * - `task_done`: when the agent has finished answering a message.
 */
export type HookEvent = "before_tool" | "after_tool" | "task_done";

/**
 * A shell command of the user's that runs at a point in a task, as the user and outside the
 * sandbox, in the folder the task works in. What it is about arrives as JSON on its standard
 * input (`event`, `tool`, `input`, `file`, `output`, `session`, `project`, `cwd`) and in the
 * variables NEOBOT_HOOK_EVENT, NEOBOT_TOOL, NEOBOT_TOOL_INPUT, NEOBOT_FILE, NEOBOT_SESSION and
 * NEOBOT_PROJECT.
 */
export interface Hook {
  id: string;
  event: HookEvent;
  /** The tools it is for, by name; empty for every tool. Not used by `task_done`. */
  tools: string[];
  command: string;
  /** The folder of the only project it runs in; null for all. */
  project: string | null;
  enabled: boolean;
}

export type HookInput = Omit<Hook, "id">;

/**
 * A message the user can send by name: `/name`, and whatever follows as its arguments. It is a
 * Markdown file in the project's `.neobot/commands` or `.claude/commands`, or in the data
 * folder's `commands`.
 */
export interface CommandInfo {
  name: string;
  description: string;
  /** What to write after the name, as the file's `argument-hint` says; "" when it says nothing. */
  argumentHint: string;
  source: "project" | "user";
}

/** Whether a provider has a saved key. The key itself never leaves the host. */
export interface KeyStatus {
  provider: ProviderId;
  configured: boolean;
  /** Start and last four characters of the saved key, e.g. `sk-ant-…a1B2`. */
  hint: string | null;
}

/**
 * Outcome of checking a key, as a code clients turn into their own words:
 * - `ok`: the key works; `models` lists what it can use when the provider says.
 * - `no_key`: there was no key to check.
 * - `need_base_url`: the provider needs an endpoint first.
 * - `rejected`: the API refused the key (401).
 * - `forbidden`: the key may not use the API (403); `detail` has the provider's reason.
 * - `model_unavailable`: the key works but cannot use `detail`, the configured model.
 * - `unreachable`: the endpoint `detail` could not be reached.
 * - `no_model_list`: the endpoint does not list models, so the key could not be checked.
 * - `error`: anything else; `detail` has the message.
 */
export type KeyCheckCode =
  | "ok"
  | "no_key"
  | "need_base_url"
  | "rejected"
  | "forbidden"
  | "model_unavailable"
  | "unreachable"
  | "no_model_list"
  | "error";

export interface KeyCheck {
  ok: boolean;
  code: KeyCheckCode;
  detail?: string;
  /** Models the key can use, newest first, when the provider lists them. */
  models?: string[];
}

/**
 * Why a run failed, as a kind clients can phrase themselves plus the provider's own words.
 * - `no_key`: no key is saved for the session's provider.
 * - `auth`: the API rejected the key.
 * - `forbidden`: the API refused the request.
 * - `rate_limit`, `connection`, `api`: as named; `other`: anything else.
 */
export interface RunError {
  kind: "no_key" | "auth" | "forbidden" | "rate_limit" | "connection" | "api" | "other";
  detail: string;
}

export interface UndoResult {
  /** How many files were put back. */
  files: number;
  /** The message whose changes were reverted. */
  label: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  /** The project the task belongs to, and the folder it works in unless it has a worktree. */
  workspace: string;
  /**
   * Set for a task that works in a git worktree of its own instead of the project's folder:
   * where that is, and the branch that was made for it.
   */
  worktree?: { path: string; branch: string };
  createdAt: string;
  updatedAt: string;
  /** Kept, but left out of the task list unless archived tasks are asked for. */
  archived?: boolean;
}

/** A task found by a search. */
export interface SessionMatch {
  session: SessionSummary;
  /** The words around the first place the conversation matched; null when only the title did. */
  excerpt: string | null;
}

/** The picture types every provider's API takes. */
export type ImageMediaType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";

export const IMAGE_MEDIA_TYPES: readonly ImageMediaType[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/**
 * Something the user attached to a message.
 * - `image`: a picture for the model to look at, as base64, already small enough to send
 *   (at most 5 MB). `path` is the file it came from, when it came from one.
 * - `path`: any other file, or a folder, on this computer, by absolute path. The agent is told
 *   where it is and may read it without asking. A PDF of up to 10 MB is also shown to the model
 *   itself, pages and all, when the model takes PDFs.
 */
export type AttachmentInput =
  | { kind: "image"; name: string; mediaType: ImageMediaType; data: string; path?: string }
  | { kind: "path"; path: string };

/**
 * Something the user pointed at with @ in a message: a file or folder of the workspace by its
 * path in it, or a skill, connector or plugin by name.
 */
export type MentionInput =
  | { kind: "file"; path: string }
  | { kind: "skill" | "connector" | "plugin"; name: string };

/** What a message carries besides its text. */
export interface MessageExtras {
  attachments?: AttachmentInput[];
  mentions?: MentionInput[];
  /**
   * The client's name for the message. A message sent while the agent is working waits its
   * turn; this is how the client hears that it was delivered, or withdraws it first.
   */
  id?: string;
}

/** An attachment or mention as a client shows it with the message. */
export interface MessageAttachment {
  kind: "image" | "file" | "folder" | "skill" | "connector" | "plugin";
  name: string;
  /** For files, folders and pictures that are files: where it is; relative when inside the workspace. */
  path?: string;
  /** For a picture: the picture, as a data URL. */
  dataUrl?: string;
}

/** One row of a conversation as a client shows it, rebuilt from the saved history. */
export type TranscriptItem =
  /** `at` is where the message is in the task's history, for one a new task can branch off before; 0 is the first. */
  | { type: "user"; text: string; attachments?: MessageAttachment[]; at?: number }
  | { type: "assistant"; text: string }
  /** A plan the agent presented in plan mode, as Markdown. */
  | { type: "plan"; text: string }
  /** From here the model works from `summary` in place of the rows above, which it no longer sees. */
  | { type: "compaction"; summary: string }
  | {
      type: "tool";
      id: string;
      name: string;
      summary: string;
      target: string;
      status: "running" | "done" | "error";
      preview: string;
    };

/**
 * Where a skill comes from.
 * - `user`: the user's own, in `<data dir>/skills`.
 * - `plugin`: part of an installed plugin.
 * - `project`: in a workspace's `.neobot/skills` or `.claude/skills`, used only there.
 * - `builtin`: comes with NeoBot, in `<data dir>/builtin-skills`; one of the same name in any other place replaces it.
 */
export type SkillSource = "user" | "plugin" | "project" | "builtin";

/** A folder with a SKILL.md: instructions and files the agent loads when a task calls for them. */
export interface SkillInfo {
  /** Stable across restarts: `user/<folder>`, `builtin/<folder>` or `plugin/<plugin>/<folder>`. */
  id: string;
  /** What the agent asks for; a plugin's skills are `<plugin>:<name>`. */
  name: string;
  description: string;
  source: SkillSource;
  plugin: string | null;
  /** The skill's folder. */
  path: string;
  enabled: boolean;
  /** Why the agent cannot use it, in English, e.g. SKILL.md has no description; null when it can. */
  problem: string | null;
}

/**
 * How NeoBot reaches an MCP server.
 * - `stdio`: starts `command` on this computer and talks to it over stdin and stdout.
 * - `http`: Streamable HTTP at `url`.
 * - `sse`: the older HTTP with Server-Sent Events at `url`.
 */
export type ConnectorTransport = "stdio" | "http" | "sse";

/** What a client sends to add or change a connector. */
export interface ConnectorInput {
  name: string;
  transport: ConnectorTransport;
  command: string | null;
  args: string[];
  url: string | null;
  /** Environment for a `stdio` server. A null value keeps the saved one. */
  env: Record<string, string | null>;
  /** HTTP headers, such as Authorization. A null value keeps the saved one. */
  headers: Record<string, string | null>;
}

export interface ConnectorTool {
  name: string;
  description: string;
  /** The server says the tool changes nothing, so it runs without asking. */
  readOnly: boolean;
}

/**
 * What the host last saw of a connector; listing never connects.
 * - `authorizing`: waiting for the user to sign in in their browser.
 * - `error.code`: `auth` when the server wants a sign-in (see `signInConnector`), `timeout`, or `other`.
 *   `detail` is empty for an `auth` error that only means nobody has signed in yet.
 */
export type ConnectorStatus =
  | { state: "idle" }
  | { state: "connecting" }
  | { state: "authorizing" }
  | { state: "connected"; tools: ConnectorTool[] }
  | { state: "error"; code: "auth" | "timeout" | "other"; detail: string };

/** An MCP server whose tools new tasks can use. */
export interface ConnectorInfo {
  /** A user connector's own id, or `plugin/<plugin>/<server>`. */
  id: string;
  name: string;
  transport: ConnectorTransport;
  command: string | null;
  args: string[];
  url: string | null;
  /** Names only: the values are kept encrypted and never leave the host. */
  envNames: string[];
  headerNames: string[];
  enabled: boolean;
  /** The plugin that brought it; it cannot be edited or removed on its own. */
  plugin: string | null;
  /** The user signed in to it with OAuth; the tokens are kept encrypted. */
  signedIn: boolean;
  status: ConnectorStatus;
}

/** A bundle of skills and connectors in the Claude Code plugin layout (`.claude-plugin/plugin.json`). */
export interface PluginInfo {
  /** From its manifest; also its folder name under `<data dir>/plugins`. */
  name: string;
  version: string | null;
  description: string;
  author: string | null;
  /** The git address or folder it was installed from. */
  source: string;
  path: string;
  enabled: boolean;
  /** What its skills and connectors are called. */
  skills: string[];
  connectors: string[];
  /** Parts it has that NeoBot does not run: `commands`, `agents`, `hooks`. */
  unsupported: string[];
  /** Why it cannot be read, in English, e.g. its folder is gone; null when it can. */
  problem: string | null;
}

export interface PendingPermission {
  requestId: string;
  request: PermissionRequest;
}

export interface SessionView extends SessionSummary {
  provider: ProviderId;
  model: string;
  permissionMode: PermissionMode;
  busy: boolean;
  items: TranscriptItem[];
  /** The agent's latest checklist for the current task. */
  todos: TodoItem[];
  /** Approvals the agent is waiting for. */
  pendingPermissions: PendingPermission[];
  /** Connectors this session could not reach when it was created, so it has none of their tools. */
  unavailableConnectors: { name: string; detail: string }[];
  spending: Spending;
  /** Messages sent while the agent was working that have not reached the model yet, in order. */
  queued: { id: string; text: string }[];
  /** How much of the model's context the conversation takes, and how much there is, in tokens. */
  contextTokens: number;
  contextWindow: number;
}

/** One entry of a workspace folder, for a file browser. Paths are relative to the workspace. */
export interface FileEntry {
  name: string;
  path: string;
  kind: "file" | "directory";
  /** Bytes, for files. */
  size: number | null;
}

/** What a client needs to show a workspace file; large and binary files are described, not sent. */
export type FilePreview =
  | { kind: "text"; path: string; size: number; content: string }
  | { kind: "image"; path: string; size: number; dataUrl: string }
  | { kind: "binary" | "too_large"; path: string; size: number };

/** A file that differs from its version before the agent touched it, or from the last git commit. */
export interface FileChange {
  path: string;
  status: "added" | "modified" | "deleted";
  additions: number;
  deletions: number;
  binary: boolean;
}

/** A unified-diff hunk; each line starts with " ", "+" or "-". */
export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface FileDiff extends FileChange {
  hunks: DiffHunk[];
  /** True when the file is too large to diff. */
  tooLarge: boolean;
}

/** Where a folder's git repository stands. */
export interface RepoState {
  /** The branch checked out; null when HEAD is detached. */
  branch: string | null;
  /** The commit checked out, abbreviated; "" in a repository that has no commit yet. */
  head: string;
  /** Local branches, the one last committed to first. */
  branches: string[];
  /** The remote a push goes to; null when the repository has none. */
  remote: string | null;
  /** The branch on a remote that this one follows, such as "origin/main"; null before the first push. */
  upstream: string | null;
  /** Commits here that the remote does not have yet. */
  ahead: number;
  /** Commits on the remote, as last fetched, that are not here. */
  behind: number;
  /** Files that differ from the last commit. */
  changed: number;
}

/** What a push leaves: the repository afterwards, and the page that opens a pull request for the branch, when one is known. */
export interface PushResult {
  repo: RepoState;
  page: string | null;
}

/** How a task is started. */
export interface SessionOptions {
  /**
   * Work in a new git worktree on a branch of its own, made from the project's current commit,
   * so the project's folder and other tasks are left alone.
   */
  worktree?: boolean;
  /** Words to name the branch after, such as the first message. */
  hint?: string;
}

/** Pushed from the host to every connected client. */
export type HostEvent =
  | { type: "agent"; sessionId: string; event: AgentEvent }
  | { type: "permission_request"; sessionId: string; requestId: string; request: PermissionRequest }
  | { type: "permission_settled"; sessionId: string; requestId: string }
  | { type: "run_end"; sessionId: string; result: RunResult | null; error: RunError | null }
  | { type: "session_updated"; session: SessionSummary }
  | { type: "session_deleted"; sessionId: string }
  /** What `git clone` last reported; `percent` is that of its current stage, when it gives one. */
  | { type: "clone_progress"; id: string; text: string; percent: number | null };

/**
 * What a client can ask of the local host. The desktop app reaches it over Electron IPC;
 * the same calls are meant to be served over local HTTP and WebSocket when the host
 * becomes a separate process.
 */
export interface HostApi {
  getSettings(): Promise<Settings>;
  updateSettings(patch: Partial<Settings>): Promise<Settings>;
  updateProvider(provider: ProviderId, patch: Partial<ProviderSettings>): Promise<Settings>;
  getKeyStatus(provider: ProviderId): Promise<KeyStatus>;
  /**
   * Tries a key against the provider's configured endpoint without spending tokens;
   * `null` checks the saved key.
   */
  checkKey(provider: ProviderId, key: string | null): Promise<KeyCheck>;
  /** Models the saved key can use, newest first; empty when the provider does not list them. */
  listModels(provider: ProviderId): Promise<string[]>;
  saveKey(provider: ProviderId, key: string): Promise<KeyStatus>;
  removeKey(provider: ProviderId): Promise<KeyStatus>;
  listSessions(): Promise<SessionSummary[]>;
  /**
   * Tasks whose title, or what the user and the agent said in them, contains the text, whatever
   * its case: title matches first, then the others, each newest first. Archived tasks are
   * among them. Empty for fewer than two characters.
   */
  searchSessions(query: string): Promise<SessionMatch[]>;
  /**
   * Starts a task in a folder, which becomes a project, or is shown again if it was hidden.
   * With `worktree`, refuses a folder that is not the top of a git repository with a commit.
   */
  createSession(workspace: string, options?: SessionOptions): Promise<SessionView>;
  /** Adds an existing folder as a project, or shows it again and moves it to the top. */
  addProject(folder: string): Promise<ProjectAdded>;
  /**
   * Makes the empty folder `name` inside `parent` (made too when missing) and adds it as a
   * project. Refuses a name that is not a single folder name, or a folder that already exists.
   */
  createProject(parent: string, name: string): Promise<ProjectAdded>;
  /**
   * Clones a git repository into a new folder and adds it as a project. Refuses a local path,
   * an address git would have to ask a password for, and a folder that already exists. A
   * clone that fails or is cancelled leaves no folder behind.
   */
  cloneProject(request: CloneRequest): Promise<ProjectAdded>;
  /** Stops a clone under way; its `cloneProject` then fails. Unknown ids are ignored. */
  cancelClone(id: string): Promise<void>;
  /** Renames a project in the sidebar, or hides or shows it. The folder itself is never changed. */
  updateProject(folder: string, patch: ProjectPatch): Promise<Settings>;
  openSession(id: string): Promise<SessionView>;
  /**
   * Moves a task to another model, of any provider with a saved key. The new model cannot take
   * over the old one's reasoning, so the conversation is summarized first and goes on from the
   * summary. Returns at once, like `send`; `run_end` says when it is done.
   */
  setSessionModel(sessionId: string, provider: ProviderId, model: string): Promise<void>;
  /**
   * A new task with this one's conversation as it was before message `at` (a user item's `at`,
   * not the first message), for trying again from there. This task stays as it is, and no file
   * is changed back.
   */
  forkSession(sessionId: string, at: number): Promise<SessionView>;
  /** Changes what the task is called in lists. */
  renameSession(sessionId: string, title: string): Promise<SessionSummary>;
  setSessionArchived(sessionId: string, archived: boolean): Promise<SessionSummary>;
  /**
   * Stops the task if it is running and deletes its conversation for good. The project's files
   * are not touched. A worktree made for the task goes with it, uncommitted changes included,
   * unless another task works there too; its branch is kept when it has commits of its own.
   */
  deleteSession(sessionId: string): Promise<void>;
  /**
   * Starts the agent on a message and returns at once; progress arrives as host events. A
   * message may be attachments alone, with an empty prompt. While the agent is working, the
   * message waits instead: it reaches the model with the results of the tools then running,
   * or after the reply if there are none, and `user_message` says when. A waiting message
   * goes without its PDFs shown as documents, and is dropped if the run stops first.
   */
  send(sessionId: string, prompt: string, extras?: MessageExtras): Promise<void>;
  /** Takes back a message that is still waiting. False when it has already reached the model. */
  withdraw(sessionId: string, messageId: string): Promise<boolean>;
  stop(sessionId: string): Promise<void>;
  /**
   * Summarizes the conversation now, so the model goes on from the summary. Returns at once,
   * like `send`: progress arrives as host events, ending with `run_end`.
   */
  compact(sessionId: string): Promise<void>;
  /** Reverts the files changed by the session's last message; null when there was nothing to revert. */
  undo(sessionId: string): Promise<UndoResult | null>;
  setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void>;
  /** Every "always allow" the user has given, by project. */
  listPermissionRules(): Promise<ProjectRules[]>;
  /** Takes one back, also in the tasks now open in that project. */
  removePermissionRule(workspace: string, rule: string): Promise<ProjectRules[]>;
  answerPermission(requestId: string, decision: PermissionDecision): Promise<void>;
  /**
   * Browses a project, a folder a session works in, or the last one chosen for a new task;
   * other folders are refused. `path` is relative to the workspace, "" for its root.
   */
  listDirectory(workspace: string, path: string): Promise<FileEntry[]>;
  readWorkspaceFile(workspace: string, path: string): Promise<FilePreview>;
  /**
   * Files and folders of a workspace whose path matches what the user has typed so far, best
   * first, leaving out what .gitignore hides. An empty query lists the ones nearest the top.
   */
  searchFiles(workspace: string, query: string): Promise<FileEntry[]>;
  /** Files the session's agent changed, plus uncommitted changes when the workspace is a git repository. */
  listChanges(sessionId: string): Promise<FileChange[]>;
  getFileDiff(sessionId: string, path: string): Promise<FileDiff>;
  /** The git repository a task works in; null when its folder is not in one. */
  getRepo(sessionId: string): Promise<RepoState | null>;
  /** The same for a project's folder, before a task is started there. */
  getProjectRepo(workspace: string): Promise<RepoState | null>;
  /**
   * Commits the changed files at `paths` (from `listChanges`), or all of them for null. The
   * repository's hooks run, as for any commit. Refused while the task is working.
   */
  commitChanges(sessionId: string, message: string, paths: string[] | null): Promise<RepoState>;
  /** A commit message for those changes, written by the task's model outside its conversation. */
  suggestCommitMessage(sessionId: string, paths: string[] | null): Promise<string>;
  /** Checks out a local branch, or makes `branch` from the current commit and checks it out. Refused while the task is working. */
  switchBranch(sessionId: string, branch: string, create: boolean): Promise<RepoState>;
  /** Pushes the branch checked out to its remote, which it then follows. Never forces. */
  pushBranch(sessionId: string): Promise<PushResult>;

  /** The commands a message in this folder can be: the project's own and the user's. */
  listCommands(workspace: string): Promise<CommandInfo[]>;
  /** Every note kept, oldest first. */
  listMemories(): Promise<Memory[]>;
  /** Keeps a note, or changes the one with `id`. Tasks under way keep the notes they started with. */
  saveMemory(input: { text: string; project: string | null }, id: string | null): Promise<Memory[]>;
  removeMemory(id: string): Promise<Memory[]>;
  listHooks(): Promise<Hook[]>;
  /** Adds a hook, or changes the one with `id`. It applies from the next tool call of every task. */
  saveHook(input: HookInput, id: string | null): Promise<Hook[]>;
  removeHook(id: string): Promise<Hook[]>;

  /** The user's skills and those of enabled plugins. Project skills are found per task and not listed. */
  listSkills(): Promise<SkillInfo[]>;
  /** A skill's SKILL.md as written. */
  readSkill(id: string): Promise<string>;
  setSkillEnabled(id: string, enabled: boolean): Promise<SkillInfo[]>;
  /** Copies a folder that has a SKILL.md into the user's skills. */
  installSkill(folder: string): Promise<SkillInfo[]>;
  /** Deletes one of the user's own skills. */
  removeSkill(id: string): Promise<SkillInfo[]>;

  /** Changes to skills, connectors and plugins apply to tasks created afterwards. */
  listConnectors(): Promise<ConnectorInfo[]>;
  /** Adds a connector, or changes the one with `id`. */
  saveConnector(input: ConnectorInput, id: string | null): Promise<ConnectorInfo[]>;
  /** Adds the servers of an `mcpServers` object, as Claude Desktop and Claude Code write it. */
  importConnectors(json: string): Promise<ConnectorInfo[]>;
  setConnectorEnabled(id: string, enabled: boolean): Promise<ConnectorInfo[]>;
  removeConnector(id: string): Promise<ConnectorInfo[]>;
  /** Connects, again if it already was, and lists the connector's tools. */
  testConnector(id: string): Promise<ConnectorInfo>;
  /** Signs in to a remote connector with OAuth in the user's browser, and connects once they have. */
  signInConnector(id: string): Promise<ConnectorInfo>;
  /** Forgets the connector's OAuth sign-in. */
  signOutConnector(id: string): Promise<ConnectorInfo>;

  listPlugins(): Promise<PluginInfo[]>;
  /** Installs from a git address or a local folder. */
  installPlugin(source: string): Promise<PluginInfo[]>;
  setPluginEnabled(name: string, enabled: boolean): Promise<PluginInfo[]>;
  removePlugin(name: string): Promise<PluginInfo[]>;
}
