import { randomUUID } from "node:crypto";
import { access, cp, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type {
  CloneRequest,
  CommandInfo,
  ConnectorInfo,
  ConnectorInput,
  HostApi,
  HostEvent,
  Hook,
  HookInput,
  KeyCheck,
  KeyStatus,
  Memory,
  MentionInput,
  MessageExtras,
  PendingPermission,
  PermissionDecision,
  FileChange,
  FileDiff,
  FileEntry,
  FilePreview,
  PermissionMode,
  PluginInfo,
  ProjectAdded,
  ProjectPatch,
  ProjectRules,
  ProviderId,
  ProviderSettings,
  PushResult,
  RepoState,
  RunError,
  RunResult,
  SessionMatch,
  SessionOptions,
  SessionSummary,
  SessionView,
  Settings,
  SkillInfo,
  UndoResult,
} from "@neobot/protocol";
import type { Tool as McpTool } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { AgentSession, defaultDataDir } from "./agent";
import { hasExtras, parseMessageExtras } from "./attachments";
import { rankPaths, WorkspaceBrowser } from "./browse";
import { type Capability, loadCapabilities, saveCapabilities } from "./capabilities";
import { commandInfo, findCommands } from "./commands";
import { HookStore, sessionHooks } from "./hooks";
import { MemoryStore } from "./memory";
import { ExtensionCatalog } from "./extensions";
import { type ConnectorAddInput, type ConnectorControl, connectorControlTools } from "./extensions/agent-tools";
import {
  ConnectorError,
  ConnectorManager,
  type ConnectorDefinition,
  type ConnectorToolSpec,
  connectorTool,
  connectorToolSpecs,
  loadToolSnapshot,
  parseServers,
  saveToolSnapshot,
} from "./extensions/connectors";
import { deletePlugin, installPlugin } from "./extensions/plugins";
import { findSkills, parseSkillFile, SKILL_FILE, type Skill, skillInfo } from "./extensions/skills";
import { connectorOAuthSecretName, connectorSecretName, type SavedConnector, skillsDir } from "./extensions/store";
import { classifyModelError, MissingKeyError } from "./model/errors";
import {
  checkProviderKey,
  createModelClient,
  type Credentials,
  listProviderModels,
  modelFacts,
  PROVIDER_NAMES,
} from "./model/factory";
import type { ModelClient, ModelTurnRequest } from "./model/types";
import type { Approver } from "./permissions";
import { MAX_PROJECT_NAME, projectFolderName, withProject } from "./projects";
import { PermissionRules } from "./rules";
import { cloneFailure, cloneProgress, gitAddress } from "./git";
import {
  addWorktree,
  commitChanges,
  describeChanges,
  pushBranch,
  removeWorktree,
  repoState,
  runGit,
  switchBranch,
  type Worktree,
  worktreeBranch,
} from "./repo";
import { type CommandSandbox, systemSandbox } from "./sandbox";
import { runProcess } from "./process";
import { keyHint, type SecretStore } from "./secrets";
import {
  cleanTitle,
  isSessionId,
  listSessions,
  readSessionMeta,
  searchSessions,
  sessionsDir,
  summaryOfMeta,
  titleFrom,
  writeSessionMeta,
} from "./sessions";
import { SettingsStore } from "./settings";
import { defaultTools, type Tool, ToolError, webTools } from "./tools";
import { Transcript } from "./transcript";
import { listFiles } from "./tools/search";
import { type BrowserControl, browserTools, unavailableBrowser } from "./tools/browser";
import { type ComputerControl, computerTools, unavailableComputer } from "./tools/computer";
import { Workspace } from "./workspace";

/** HostService's `gateway` option: see there. */
export interface ModelGateway {
  /** What the user knows it as, for messages such as "Not signed in to …". */
  name: string;
  /**
   * Where its Chat Completions endpoint is, e.g. `https://example.com/llm/v1`. Read at every
   * use, like `signedIn`, so a client may change it (another site, another account) at any time.
   */
  baseURL: string;
  fetch: typeof fetch;
  signedIn(): boolean | Promise<boolean>;
}

export interface HostServiceOptions {
  dataDir?: string;
  /**
   * Where the worktrees of tasks are made, by default beside the data folder: not inside it,
   * where no command of the agent's may write.
   */
  worktreesDir?: string;
  secrets: SecretStore;
  emit: (event: HostEvent) => void;
  /** Replaces the model new and resumed sessions talk to; tests pass a scripted one. */
  createModel?: (provider: ProviderId, model: string) => ModelClient;
  /** Replaces the check of a key against the provider. */
  checkKey?: (provider: ProviderId, options: Credentials & { model: string }) => Promise<KeyCheck>;
  /** Replaces listing the provider's models. */
  listModels?: (provider: ProviderId, credentials: Credentials) => Promise<string[]>;
  /** Shows a web page in the user's browser, for signing in to a connector; without it, no sign-in can start. */
  openExternal?: (url: string) => Promise<void>;
  /** What holds commands in while the setting is on: by default the system's sandbox, null for none. */
  sandbox?: CommandSandbox | null;
  /** The client's built-in browser; with it, new sessions get the browser tools while the setting is on. */
  browser?: BrowserControl;
  /** The client's hold on the screen, mouse and keyboard; with it, new sessions get the computer tools while the setting is on. */
  computer?: ComputerControl;
  /**
   * A model gateway this client signs the user in to, offered as the `gateway` provider: Chat
   * Completions at `baseURL`, every request made with `fetch`, which adds the user's sign-in and
   * turns the gateway's own error replies into HTTP errors. It takes no key; `signedIn` says
   * whether it can be used now.
   */
  gateway?: ModelGateway;
  /**
   * Tools of the client's own that every session gets beside the built-in ones, such as an app's
   * tools for its documents. A tool learns which project it works for from `ctx.workspace`.
   */
  tools?: readonly Tool[];
  /** Replace NeoBot's system prompts, for a client that is an agent of its own. */
  systemPrompt?: string;
  subAgentPrompt?: string;
  /** What a session's first message starts with in place of the standard environment block. */
  environment?: (workspace: string, context: { skills: readonly { name: string; description: string }[]; memory: string }) => Promise<string>;
}

interface LiveSession {
  session: AgentSession;
  running: AbortController | null;
  /** Settles when the run under way has ended and been reported. */
  ended: Promise<void>;
  unavailableConnectors: { name: string; detail: string }[];
}

interface Waiting extends PendingPermission {
  sessionId: string;
  resolve: (decision: PermissionDecision) => void;
}

const FILE_LIST_FRESH_MS = 10_000;
const COMMIT_MESSAGE_DIFF_CHARS = 24_000;
const COMMIT_MESSAGE_PROMPT =
  "You write git commit messages. You are given a repository's recent commit subjects and the changes about to be committed. " +
  "Write the message for those changes: a first line of at most 72 characters that says what the commit does, in the style and " +
  "language of the recent commits when there are any; then, only if the change needs explaining, an empty line and a short body " +
  "saying what changed and why. Reply with the message alone: no quotes, no code fence, nothing before or after it.";

const PROVIDERS: readonly ProviderId[] = ["anthropic", "openai", "openai-compatible", "gateway"];
const PERMISSION_MODES: readonly PermissionMode[] = ["ask", "accept-edits", "bypass", "plan"];
const DECISIONS: readonly PermissionDecision[] = ["allow", "allow-always", "deny"];

/** A skill's folder name under `<data dir>/skills`. */
const SKILL_FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const connectorInputSchema = z
  .object({
    name: z.string().trim().min(1).max(64),
    transport: z.enum(["stdio", "http", "sse"]),
    command: z.string().trim().nullable(),
    args: z.array(z.string()).max(200),
    url: z.string().trim().nullable(),
    env: z.record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "not an environment variable name"), z.string().nullable()),
    headers: z.record(z.string().regex(/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/, "not a header name"), z.string().nullable()),
  })
  .superRefine((value, ctx) => {
    if (value.transport === "stdio" && !value.command) {
      ctx.addIssue({ code: "custom", path: ["command"], message: "a local connector needs a command" });
    }
    if (value.transport !== "stdio" && !/^https?:\/\/\S+$/i.test(value.url ?? "")) {
      ctx.addIssue({ code: "custom", path: ["url"], message: "a remote connector needs an http or https address" });
    }
  });

/**
 * The local host behind every client: settings, keys and agent sessions. Clients call it
 * through {@link HostApi} and receive progress through `emit`.
 */
const PROJECT_CLONE_TIMEOUT_MS = 60 * 60_000;

export class HostService implements HostApi {
  readonly dataDir: string;
  private readonly worktreesDir: string;
  private readonly settings: SettingsStore;
  private readonly live = new Map<string, LiveSession>();
  private readonly loading = new Map<string, Promise<LiveSession>>();
  private readonly waiting = new Map<string, Waiting>();
  private readonly clones = new Map<string, AbortController>();
  private readonly rules: PermissionRules;
  private readonly memory: MemoryStore;
  private readonly hooks: HookStore;
  private readonly sandbox: Promise<CommandSandbox | null>;
  /** Sessions deleted while this host runs, so a late request cannot bring one back to life. */
  private readonly deleted = new Set<string>();
  private fileList: { dir: string; at: number; files: Promise<string[]> } | null = null;
  private readonly catalog: ExtensionCatalog;
  private readonly connectors = new ConnectorManager((id) => this.catalog.oauthStore(id));
  /** Connector ids by lower-case name, as last read, for permission checks that cannot wait. */
  private connectorIds = new Map<string, string>();
  private readonly control: ConnectorControl = {
    add: (input, signal) => this.addConnectorForAgent(input, signal),
    list: () => this.describeConnectors(),
    call: (name, tool, args, signal) => this.callConnectorByName(name, tool, args, signal),
    isReadOnly: (name, tool) => {
      const id = this.connectorIds.get(name.toLowerCase());
      const status = id ? this.connectors.status(id) : null;
      return status?.state === "connected" && status.tools.some((t) => t.name === tool && t.readOnly);
    },
  };

  constructor(private readonly options: HostServiceOptions) {
    this.dataDir = options.dataDir ?? defaultDataDir();
    this.worktreesDir = path.resolve(options.worktreesDir ?? `${this.dataDir}-worktrees`);
    this.settings = new SettingsStore(this.dataDir);
    this.catalog = new ExtensionCatalog(this.dataDir, options.secrets);
    this.rules = new PermissionRules(this.dataDir);
    this.memory = new MemoryStore(this.dataDir);
    this.hooks = new HookStore(this.dataDir);
    this.sandbox = options.sandbox === undefined ? systemSandbox() : Promise.resolve(options.sandbox);
  }

  getSettings(): Promise<Settings> {
    return this.settings.get();
  }

  async updateSettings(patch: Partial<Settings>): Promise<Settings> {
    const settings = await this.settings.update(patch);
    const sandbox = settings.sandbox ? await this.sandbox : null;
    for (const { session } of this.live.values()) session.setSandbox(sandbox);
    return settings;
  }

  async updateProvider(provider: ProviderId, patch: Partial<ProviderSettings>): Promise<Settings> {
    const settings = await this.settings.updateProvider(knownProvider(provider), patch);
    for (const { session } of this.live.values()) {
      if (session.provider === provider) session.setContextWindow(settings.providers[provider].contextWindow);
    }
    return settings;
  }

  /** For the gateway, `configured` says whether the user is signed in to it. */
  async getKeyStatus(provider: ProviderId): Promise<KeyStatus> {
    if (knownProvider(provider) === "gateway") return { provider, configured: await this.gatewaySignedIn(), hint: null };
    const key = await this.options.secrets.get(secretName(provider));
    return { provider, configured: key !== null, hint: key === null ? null : keyHint(key) };
  }

  async checkKey(provider: ProviderId, key: string | null): Promise<KeyCheck> {
    const credentials = await this.credentialsFor(knownProvider(provider), key?.trim() || null);
    if (!credentials) return { ok: false, code: "no_key" };
    const { model } = (await this.settings.get()).providers[provider];
    return (this.options.checkKey ?? checkProviderKey)(provider, { ...credentials, model });
  }

  async listModels(provider: ProviderId): Promise<string[]> {
    const credentials = await this.credentialsFor(knownProvider(provider), null);
    if (!credentials) return [];
    return (this.options.listModels ?? listProviderModels)(provider, credentials);
  }

  async saveKey(provider: ProviderId, key: string): Promise<KeyStatus> {
    if (knownProvider(provider) === "gateway") throw new Error("The model gateway takes no key: the app signs you in to it.");
    const trimmed = key.trim();
    if (trimmed.length < 8 || /\s/.test(trimmed)) throw new Error("That does not look like an API key.");
    await this.options.secrets.set(secretName(provider), trimmed);
    return this.getKeyStatus(provider);
  }

  async removeKey(provider: ProviderId): Promise<KeyStatus> {
    if (knownProvider(provider) !== "gateway") await this.options.secrets.delete(secretName(provider));
    return this.getKeyStatus(provider);
  }

  /** What reaches a provider: its saved key (or `key`) and endpoint, or the client's gateway. Null when there is nothing to reach it with. */
  private async credentialsFor(provider: ProviderId, key: string | null): Promise<Credentials | null> {
    if (provider === "gateway") {
      const gateway = this.options.gateway;
      if (!gateway || !(await this.gatewaySignedIn())) return null;
      // The SDK wants a key; the gateway's fetch signs the request in its own way.
      return { apiKey: "gateway", baseURL: gateway.baseURL, fetch: gateway.fetch };
    }
    const apiKey = key || (await this.options.secrets.get(secretName(provider)));
    if (!apiKey) return null;
    return { apiKey, baseURL: (await this.settings.get()).providers[provider].baseURL };
  }

  private async gatewaySignedIn(): Promise<boolean> {
    return this.options.gateway ? Boolean(await this.options.gateway.signedIn()) : false;
  }

  private providerName(provider: ProviderId): string {
    return provider === "gateway" ? (this.options.gateway?.name ?? PROVIDER_NAMES.gateway) : PROVIDER_NAMES[provider];
  }

  listSessions(): Promise<SessionSummary[]> {
    return listSessions(this.dataDir);
  }

  searchSessions(query: string): Promise<SessionMatch[]> {
    return searchSessions(this.dataDir, query);
  }

  async createSession(workspace: string, options: SessionOptions = {}): Promise<SessionView> {
    const dir = await existingFolder(workspace);
    const current = await this.settings.get();
    if (current.providers[current.provider].model === "") throw new Error(`Choose a model for ${this.providerName(current.provider)} in Settings first.`);
    let worktree: Worktree | undefined;
    if (options?.worktree === true) {
      const tag = randomUUID();
      worktree = await addWorktree(dir, path.join(this.worktreesDir, tag.slice(0, 8), path.basename(dir)), worktreeBranch(options.hint ?? "", tag));
    }
    try {
      return await this.createIn(dir, worktree);
    } catch (err) {
      if (worktree) await removeWorktree(dir, worktree).catch(() => {});
      throw err;
    }
  }

  private async createIn(dir: string, worktree: Worktree | undefined): Promise<SessionView> {
    const current = await this.settings.get();
    const settings = await this.settings.update({
      lastWorkspace: dir,
      projects: withProject(current.projects, dir, new Date().toISOString(), false),
    });
    const { provider } = settings;
    const { model } = settings.providers[provider];
    if (model === "") throw new Error(`Choose a model for ${this.providerName(provider)} in Settings first.`);
    const { specs, unavailable } = await this.connectorToolsForNewSession();
    const capabilities: Capability[] = [];
    if (this.options.browser && settings.browserControl) capabilities.push("browser");
    if (this.options.computer && settings.computerControl) capabilities.push("computer");
    const live = await this.start(settings, provider, model, { workspace: dir, worktree }, specs, capabilities, unavailable);
    await saveToolSnapshot(live.session.sessionDir, specs);
    await saveCapabilities(live.session.sessionDir, capabilities);
    return this.view(live);
  }

  async openSession(id: string): Promise<SessionView> {
    return this.view(await this.get(id));
  }

  async addProject(folder: string): Promise<ProjectAdded> {
    return this.openProject(await existingFolder(folder));
  }

  async createProject(parent: string, name: string): Promise<ProjectAdded> {
    const base = path.resolve(String(parent));
    const dir = path.join(base, projectFolderName(name));
    await mkdir(base, { recursive: true });
    try {
      await mkdir(dir);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") {
        throw new Error(`There is already a folder named “${path.basename(dir)}” in ${base}.`);
      }
      throw err;
    }
    return this.openProject(dir);
  }

  async cloneProject(request: CloneRequest): Promise<ProjectAdded> {
    const id = String(request.id);
    if (id === "" || id.length > 100 || this.clones.has(id)) throw new Error("Give each clone an id of its own.");
    const remote = gitAddress(String(request.source).trim());
    if (!remote) throw new Error("That is not a git address. Use an https or ssh address, or owner/repo for GitHub.");
    const base = path.resolve(String(request.parent));
    const dir = path.join(base, projectFolderName(request.name));
    if (await exists(dir)) throw new Error(`There is already a folder named “${path.basename(dir)}” in ${base}.`);
    await mkdir(base, { recursive: true });

    const controller = new AbortController();
    this.clones.set(id, controller);
    let tail = "";
    let timer: ReturnType<typeof setTimeout> | null = null;
    let reportedAt = 0;
    const report = () => {
      timer = null;
      reportedAt = Date.now();
      const progress = cloneProgress(tail);
      if (progress) this.options.emit({ type: "clone_progress", id, ...progress });
    };
    try {
      const result = await runProcess("git", ["clone", "--progress", "--", remote, dir], {
        cwd: base,
        timeoutMs: PROJECT_CLONE_TIMEOUT_MS,
        signal: controller.signal,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        onOutput: (text) => {
          tail = (tail + text).slice(-2000);
          if (timer) return;
          const wait = reportedAt + 120 - Date.now();
          if (wait <= 0) report();
          else timer = setTimeout(report, wait);
        },
      }).catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") throw new Error("Git is not installed, or NeoBot cannot find it. Install Git, then try again.");
        throw err;
      });
      if (result.aborted) throw new Error("The clone was stopped.");
      if (result.timedOut) throw new Error(`git clone took longer than ${PROJECT_CLONE_TIMEOUT_MS / 60_000} minutes.`);
      if (result.code !== 0) throw new Error(cloneFailure(result.output));
    } catch (err) {
      // The folder did not exist before, so whatever is there is the unfinished clone.
      await rm(dir, { recursive: true, force: true });
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
      this.clones.delete(id);
    }
    return this.openProject(dir);
  }

  async cancelClone(id: string): Promise<void> {
    this.clones.get(String(id))?.abort();
  }

  async updateProject(folder: string, patch: ProjectPatch): Promise<Settings> {
    const dir = path.resolve(String(folder));
    let { projects } = await this.settings.get();
    if (!projects.some((p) => p.path === dir)) {
      // A folder tasks were started in before projects were kept.
      const newest = (await listSessions(this.dataDir))
        .filter((s) => s.workspace === dir)
        .map((s) => s.updatedAt)
        .sort()
        .at(-1);
      if (!newest) throw new Error("That folder is not one of your projects.");
      projects = withProject(projects, dir, newest, false);
    }
    const name = patch.name === undefined ? undefined : String(patch.name ?? "").trim().slice(0, MAX_PROJECT_NAME) || null;
    projects = projects.map((p) =>
      p.path === dir
        ? { ...p, ...(name !== undefined && { name }), ...(typeof patch.hidden === "boolean" && { hidden: patch.hidden }) }
        : p,
    );
    return this.settings.update({ projects });
  }

  private async openProject(dir: string): Promise<ProjectAdded> {
    const current = await this.settings.get();
    const projects = withProject(current.projects, dir, new Date().toISOString(), true);
    const settings = await this.settings.update({ lastWorkspace: dir, projects });
    const project = settings.projects.find((p) => p.path === dir);
    if (!project) throw new Error(`Could not add ${dir} as a project.`);
    return { project, settings };
  }

  async send(sessionId: string, prompt: string, extras?: MessageExtras): Promise<void> {
    const live = await this.get(sessionId);
    const text = String(prompt).trim();
    const checked = parseMessageExtras(extras);
    if (text === "" && !hasExtras(checked)) return;
    if (live.running) {
      if (live.session.enqueue(checked.id ?? randomUUID(), text, checked)) return;
      throw new Error("This session is just finishing. Send the message again.");
    }
    const controller = new AbortController();
    live.running = controller;
    const run = live.session.send(text, controller.signal, checked);
    this.options.emit({ type: "session_updated", session: live.session.summary });
    this.track(live, run);
  }

  async withdraw(sessionId: string, messageId: string): Promise<boolean> {
    return this.live.get(String(sessionId))?.session.withdraw(String(messageId)) ?? false;
  }

  async setSessionModel(sessionId: string, provider: ProviderId, model: string): Promise<void> {
    const live = await this.get(sessionId);
    if (live.running) throw new Error("This session is still working. Stop it or wait for it to finish.");
    const name = String(model).trim();
    if (name === "") throw new Error("Choose a model.");
    const settings = await this.settings.get();
    const client = this.modelFor(knownProvider(provider), name);
    const controller = new AbortController();
    live.running = controller;
    this.track(live, live.session.switchModel(client, settings.providers[provider].contextWindow, controller.signal));
  }

  async forkSession(sessionId: string, at: number): Promise<SessionView> {
    const live = await this.get(sessionId);
    if (live.running) throw new Error("This session is still working. Stop it or wait for it to finish.");
    const { session } = live;
    const start = session.history[at];
    const startsTurn =
      Number.isInteger(at) && at > 0 && start?.role === "user" && !(Array.isArray(start.content) && start.content.some((b) => b.type === "tool_result"));
    if (!startsTurn) throw new Error("A task can only branch off before one of your messages.");

    const id = randomUUID();
    const dir = path.join(sessionsDir(this.dataDir), id);
    const transcript = new Transcript(dir);
    const summaries = new Set(session.summaryIndexes);
    for (const [index, message] of session.history.slice(0, at).entries()) {
      if (summaries.has(index)) await transcript.appendSummary(message);
      else await transcript.append(message);
    }
    // What fixes the task's tool list goes with it: the same tools, in the same order, as the conversation was made with.
    for (const file of ["capabilities.json", "connector-tools.json"]) {
      await cp(path.join(session.sessionDir, file), path.join(dir, file)).catch(() => {});
    }
    const now = new Date().toISOString();
    const source = session.summary;
    await writeSessionMeta(dir, {
      id,
      title: source.title,
      workspace: source.workspace,
      provider: session.provider,
      model: session.model,
      createdAt: now,
      updatedAt: now,
      archived: false,
      permissionMode: session.permissions.mode,
      // The new task works where this one does: the files are as this one left them.
      ...(session.worktree && { worktree: session.worktree }),
    });
    const view = await this.openSession(id);
    this.options.emit({ type: "session_updated", session: (await this.get(id)).session.summary });
    return view;
  }

  async renameSession(sessionId: string, title: string): Promise<SessionSummary> {
    return this.changeSession(sessionId, { title: cleanTitle(title) });
  }

  async setSessionArchived(sessionId: string, archived: boolean): Promise<SessionSummary> {
    return this.changeSession(sessionId, { archived: archived === true });
  }

  async deleteSession(sessionId: string): Promise<void> {
    const id = String(sessionId);
    // A task that has only just started is open here before its meta.json is written.
    const known = isSessionId(id) && !this.deleted.has(id) && (this.live.has(id) || (await readSessionMeta(this.dataDir, id)) !== null);
    if (!known) throw new Error("That session no longer exists.");
    this.deleted.add(id);
    const live = this.live.get(id) ?? (await this.loading.get(id)?.catch(() => undefined));
    if (live?.running) {
      live.running.abort();
      this.settleWaiting(id, "deny");
      // A run that is still writing its transcript would make the folder again.
      await live.ended;
    }
    const meta = await readSessionMeta(this.dataDir, id);
    const worktree = live?.session.worktree ?? meta?.worktree;
    const project = live?.session.summary.workspace ?? meta?.workspace;
    live?.session.dispose();
    this.live.delete(id);
    await rm(path.join(sessionsDir(this.dataDir), id), { recursive: true, force: true });
    if (worktree && project && !(await this.worktreeInUse(worktree.path))) {
      // Only a folder this host made is taken away, whatever a saved task says its worktree is.
      const rel = path.relative(this.worktreesDir, worktree.path);
      if (rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel)) await removeWorktree(project, worktree).catch(() => {});
    }
    const { sidebar } = await this.settings.get();
    if (sidebar.sections.some((s) => s.sessionIds.includes(id))) {
      const sections = sidebar.sections.map((s) => ({ ...s, sessionIds: s.sessionIds.filter((member) => member !== id) }));
      await this.settings.update({ sidebar: { ...sidebar, sections } });
    }
    this.options.emit({ type: "session_deleted", sessionId: id });
  }

  private async worktreeInUse(dir: string): Promise<boolean> {
    if ([...this.live.values()].some((l) => l.session.worktree?.path === dir)) return true;
    return (await listSessions(this.dataDir)).some((s) => s.worktree?.path === dir);
  }

  /** A session that is open changes through itself, so its next save does not undo the change. */
  private async changeSession(sessionId: string, patch: { title?: string; archived?: boolean }): Promise<SessionSummary> {
    const id = String(sessionId);
    if (this.deleted.has(id)) throw new Error("That session no longer exists.");
    const live = this.live.get(id) ?? (await this.loading.get(id)?.catch(() => undefined));
    let summary: SessionSummary;
    if (live) {
      summary = await live.session.updateMeta(patch);
    } else {
      const meta = await readSessionMeta(this.dataDir, id);
      if (!meta) throw new Error("That session no longer exists.");
      const next = { ...meta, ...patch };
      await writeSessionMeta(path.join(sessionsDir(this.dataDir), id), next);
      summary = summaryOfMeta(next);
    }
    this.options.emit({ type: "session_updated", session: summary });
    return summary;
  }

  private track(live: LiveSession, run: Promise<RunResult>): void {
    live.ended = run.then(
      (result) => this.finish(live, result, null),
      (err: unknown) => this.finish(live, null, classifyModelError(err)),
    );
  }

  async compact(sessionId: string): Promise<void> {
    const live = await this.get(sessionId);
    if (live.running) throw new Error("This session is still working. Stop it or wait for it to finish.");
    const controller = new AbortController();
    live.running = controller;
    this.track(live, live.session.compactNow(controller.signal));
  }

  async stop(sessionId: string): Promise<void> {
    this.live.get(sessionId)?.running?.abort();
    this.settleWaiting(sessionId, "deny");
  }

  async undo(sessionId: string): Promise<UndoResult | null> {
    const live = await this.get(sessionId);
    if (live.running) throw new Error("Stop the current task before undoing.");
    const undone = await live.session.undo();
    return undone ? { files: undone.files.length, label: titleFrom(undone.label) } : null;
  }

  async setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void> {
    if (!PERMISSION_MODES.includes(mode)) throw new Error(`Unknown permission mode ${String(mode)}.`);
    const { session } = await this.get(sessionId);
    session.permissions.mode = mode;
    await session.saveMeta();
  }

  listPermissionRules(): Promise<ProjectRules[]> {
    return this.rules.list();
  }

  async removePermissionRule(workspace: string, rule: string): Promise<ProjectRules[]> {
    await this.rules.remove(String(workspace), String(rule));
    for (const { session } of this.live.values()) {
      if (session.summary.workspace === workspace) session.permissions.forget(String(rule));
    }
    return this.rules.list();
  }

  async answerPermission(requestId: string, decision: PermissionDecision): Promise<void> {
    if (!DECISIONS.includes(decision)) throw new Error(`Unknown decision ${String(decision)}.`);
    const waiting = this.waiting.get(requestId);
    if (!waiting) return;
    this.waiting.delete(requestId);
    waiting.resolve(decision);
    this.options.emit({ type: "permission_settled", sessionId: waiting.sessionId, requestId });
  }

  async listDirectory(workspace: string, rel: string): Promise<FileEntry[]> {
    return (await this.browserFor(workspace)).list(String(rel));
  }

  async readWorkspaceFile(workspace: string, rel: string): Promise<FilePreview> {
    return (await this.browserFor(workspace)).preview(String(rel));
  }

  async searchFiles(workspace: string, query: string): Promise<FileEntry[]> {
    await this.browserFor(workspace);
    const dir = path.resolve(String(workspace));
    // Listing a large project takes a moment, and the query changes with every key.
    if (this.fileList?.dir !== dir || Date.now() - this.fileList.at > FILE_LIST_FRESH_MS) {
      this.fileList = { dir, at: Date.now(), files: listFiles(dir) };
    }
    return rankPaths(await this.fileList.files, String(query));
  }

  async listChanges(sessionId: string): Promise<FileChange[]> {
    const { session } = await this.get(sessionId);
    return changesBrowser(session).changes(session.originals());
  }

  async getFileDiff(sessionId: string, rel: string): Promise<FileDiff> {
    const { session } = await this.get(sessionId);
    return changesBrowser(session).diff(String(rel), session.originals());
  }

  async getRepo(sessionId: string): Promise<RepoState | null> {
    return repoState((await this.get(sessionId)).session.place);
  }

  async getProjectRepo(workspace: string): Promise<RepoState | null> {
    await this.browserFor(workspace);
    return repoState({ dir: path.resolve(String(workspace)) });
  }

  async commitChanges(sessionId: string, message: string, paths: string[] | null): Promise<RepoState> {
    const { session } = await this.idle(sessionId);
    await commitChanges(session.place, message, checkedPaths(paths));
    return inRepo(await repoState(session.place));
  }

  async suggestCommitMessage(sessionId: string, paths: string[] | null): Promise<string> {
    const { session } = await this.idle(sessionId);
    const chosen = checkedPaths(paths);
    const browser = changesBrowser(session);
    const originals = session.originals();
    const changes = (await browser.changes(originals)).filter((change) => chosen === null || chosen.includes(change.path));
    if (changes.length === 0) throw new Error("There is nothing to commit.");
    const diffs = await Promise.all(changes.slice(0, 60).map((change) => browser.diff(change.path, originals)));
    const log = await runGit(session.place, ["log", "-8", "--format=%s"], { reads: true });
    const recent = log.code === 0 ? log.stdout.trim() : "";
    const prompt = `<recent-commits>\n${recent || "(none yet)"}\n</recent-commits>\n\n<changes>\n${describeChanges(diffs, changes.length, COMMIT_MESSAGE_DIFF_CHARS)}\n</changes>`;
    const written = await session.aside(COMMIT_MESSAGE_PROMPT, prompt);
    const message = written.replace(/^```[a-z]*\n?|\n?```$/g, "").trim();
    if (message === "") throw new Error("The model wrote no message. Write one yourself, or try again.");
    return message;
  }

  async switchBranch(sessionId: string, branch: string, create: boolean): Promise<RepoState> {
    const { session } = await this.idle(sessionId);
    await switchBranch(session.place, String(branch), create === true);
    return inRepo(await repoState(session.place));
  }

  async pushBranch(sessionId: string): Promise<PushResult> {
    const { session } = await this.get(sessionId);
    const page = await pushBranch(session.place);
    return { repo: inRepo(await repoState(session.place)), page };
  }

  /** A session nothing is running in: what the agent is in the middle of is not committed or switched away from. */
  private async idle(sessionId: string): Promise<LiveSession> {
    const live = await this.get(sessionId);
    if (live.running) throw new Error("This session is still working. Stop it or wait for it to finish.");
    return live;
  }

  async listCommands(workspace: string): Promise<CommandInfo[]> {
    await this.browserFor(workspace);
    return (await findCommands(this.dataDir, path.resolve(String(workspace)))).map(commandInfo);
  }

  listMemories(): Promise<Memory[]> {
    return this.memory.list();
  }

  async saveMemory(input: { text: string; project: string | null }, id: string | null): Promise<Memory[]> {
    await this.memory.save({ text: String(input?.text ?? ""), project: input?.project ?? null }, id === null ? null : String(id));
    return this.memory.list();
  }

  async removeMemory(id: string): Promise<Memory[]> {
    await this.memory.remove(String(id));
    return this.memory.list();
  }

  listHooks(): Promise<Hook[]> {
    return this.hooks.list();
  }

  async saveHook(input: HookInput, id: string | null): Promise<Hook[]> {
    await this.hooks.save(input, id === null ? null : String(id));
    return this.hooks.list();
  }

  async removeHook(id: string): Promise<Hook[]> {
    await this.hooks.remove(String(id));
    return this.hooks.list();
  }

  async listSkills(): Promise<SkillInfo[]> {
    return (await this.catalog.skills(null)).map(skillInfo);
  }

  async readSkill(id: string): Promise<string> {
    return readFile((await this.findSkill(id)).file, "utf8");
  }

  async setSkillEnabled(id: string, enabled: boolean): Promise<SkillInfo[]> {
    const skill = await this.findSkill(id);
    await this.catalog.store.update((ext) => ({ ...ext, disabledSkills: toggled(ext.disabledSkills, skill.id, enabled !== true) }));
    return this.listSkills();
  }

  async installSkill(folder: string): Promise<SkillInfo[]> {
    const source = path.resolve(String(folder));
    const text = await readFile(path.join(source, SKILL_FILE), "utf8").catch(() => null);
    if (text === null) throw new Error(`There is no ${SKILL_FILE} in ${source}, so it is not a skill.`);
    const { meta } = parseSkillFile(text);
    const name = typeof meta.name === "string" && SKILL_FOLDER.test(meta.name) ? meta.name : path.basename(source);
    if (!SKILL_FOLDER.test(name)) throw new Error(`"${name}" cannot be a skill's folder name.`);
    const target = path.join(skillsDir(this.dataDir), name);
    if (await exists(target)) throw new Error(`A skill named ${name} is already installed.`);
    await mkdir(skillsDir(this.dataDir), { recursive: true });
    await cp(source, target, { recursive: true, filter: (src) => path.basename(src) !== ".git" });
    return this.listSkills();
  }

  async removeSkill(id: string): Promise<SkillInfo[]> {
    const skill = await this.findSkill(id);
    if (skill.source !== "user") throw new Error("Only your own skills can be deleted; a plugin's skills go with the plugin.");
    await rm(skill.path, { recursive: true, force: true });
    await this.catalog.store.update((ext) => ({ ...ext, disabledSkills: ext.disabledSkills.filter((s) => s !== skill.id) }));
    return this.listSkills();
  }

  async listConnectors(): Promise<ConnectorInfo[]> {
    return Promise.all((await this.definitions()).map((def) => this.connectorInfo(def)));
  }

  async saveConnector(input: ConnectorInput, id: string | null): Promise<ConnectorInfo[]> {
    const parsed = connectorInputSchema.safeParse(input);
    if (!parsed.success) throw new Error(`Invalid connector: ${z.prettifyError(parsed.error)}`);
    const value = parsed.data;
    const ext = await this.catalog.store.get();
    if (id !== null && !ext.connectors.some((c) => c.id === id)) throw new Error("That connector cannot be edited: it was removed, or it belongs to a plugin.");
    if (ext.connectors.some((c) => c.id !== id && c.name.toLowerCase() === value.name.toLowerCase())) {
      throw new Error(`There is already a connector named ${value.name}.`);
    }
    const connectorId = id ?? randomUUID();
    const saved = await this.catalog.connectorSecrets(connectorId);
    const merge = (given: Record<string, string | null>, current: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(given).flatMap(([k, v]) => (v !== null ? [[k, v]] : k in current ? [[k, current[k] as string]] : [])),
      ) as Record<string, string>;
    const stdio = value.transport === "stdio";
    const env = stdio ? merge(value.env, saved.env) : {};
    const headers = stdio ? {} : merge(value.headers, saved.headers);
    const secretName = connectorSecretName(connectorId);
    if (Object.keys(env).length + Object.keys(headers).length > 0) await this.options.secrets.set(secretName, JSON.stringify({ env, headers }));
    else await this.options.secrets.delete(secretName);
    const entry: SavedConnector = {
      id: connectorId,
      name: value.name,
      transport: value.transport,
      command: stdio ? value.command : null,
      args: stdio ? value.args : [],
      url: stdio ? null : value.url,
      envNames: Object.keys(env),
      headerNames: Object.keys(headers),
    };
    await this.catalog.store.update((current) => ({
      ...current,
      connectors: id === null ? [...current.connectors, entry] : current.connectors.map((c) => (c.id === id ? entry : c)),
    }));
    await this.connectors.close(connectorId);
    return this.listConnectors();
  }

  async importConnectors(json: string): Promise<ConnectorInfo[]> {
    let value: unknown;
    try {
      value = JSON.parse(String(json));
    } catch {
      throw new Error("That is not valid JSON.");
    }
    const { servers, problems } = parseServers(value);
    if (problems.length > 0) throw new Error(`Could not read ${problems.join(", ")}: each server needs a "command" or a "url".`);
    const entries = Object.entries(servers);
    if (entries.length === 0) throw new Error('No servers found. Paste an object like {"mcpServers": {"name": {"command": "…"}}}.');
    const taken = new Set((await this.catalog.store.get()).connectors.map((c) => c.name.toLowerCase()));
    const clash = entries.find(([name]) => taken.has(name.toLowerCase()));
    if (clash) throw new Error(`There is already a connector named ${clash[0]}.`);
    for (const [name, server] of entries) await this.saveConnector({ name, ...server }, null);
    return this.listConnectors();
  }

  async setConnectorEnabled(id: string, enabled: boolean): Promise<ConnectorInfo[]> {
    const def = await this.findConnector(id);
    await this.catalog.store.update((ext) => ({ ...ext, disabledConnectors: toggled(ext.disabledConnectors, def.id, enabled !== true) }));
    if (enabled !== true) await this.connectors.close(def.id);
    return this.listConnectors();
  }

  async removeConnector(id: string): Promise<ConnectorInfo[]> {
    const def = await this.findConnector(id);
    if (def.plugin) throw new Error("A plugin's connectors go with the plugin.");
    await this.catalog.store.update((ext) => ({
      ...ext,
      connectors: ext.connectors.filter((c) => c.id !== def.id),
      disabledConnectors: ext.disabledConnectors.filter((c) => c !== def.id),
    }));
    await this.options.secrets.delete(connectorSecretName(def.id));
    await this.options.secrets.delete(connectorOAuthSecretName(def.id));
    await this.connectors.close(def.id);
    return this.listConnectors();
  }

  async testConnector(id: string): Promise<ConnectorInfo> {
    const def = await this.findConnector(id);
    await this.connectors.tools(def, true).catch(() => {});
    return this.connectorInfo(def);
  }

  async signInConnector(id: string): Promise<ConnectorInfo> {
    const def = await this.findConnector(id);
    const { openExternal } = this.options;
    if (!openExternal) throw new Error("This app cannot open a browser for the sign-in.");
    await this.connectors.signIn(def, openExternal).catch(() => {});
    return this.connectorInfo(def);
  }

  async signOutConnector(id: string): Promise<ConnectorInfo> {
    const def = await this.findConnector(id);
    await this.options.secrets.delete(connectorOAuthSecretName(def.id));
    await this.connectors.close(def.id);
    return this.connectorInfo(def);
  }

  async listPlugins(): Promise<PluginInfo[]> {
    return Promise.all(
      (await this.catalog.plugins()).map(async ({ saved, dir, contents, problem }) => {
        const roots = (contents?.skillRoots ?? []).map((root) => ({ dir: root, source: "plugin" as const, plugin: saved.name }));
        return {
          name: saved.name,
          version: contents?.version ?? null,
          description: contents?.description ?? "",
          author: contents?.author ?? null,
          source: saved.source,
          path: dir,
          enabled: saved.enabled,
          skills: (await findSkills(roots, new Set())).map((s) => s.name),
          connectors: Object.keys(contents?.servers ?? {}),
          unsupported: contents?.unsupported ?? [],
          problem,
        };
      }),
    );
  }

  async installPlugin(source: string): Promise<PluginInfo[]> {
    const installed = await installPlugin(this.dataDir, String(source));
    await this.catalog.store.update((ext) => ({
      ...ext,
      plugins: [...ext.plugins.filter((p) => p.name !== installed.name), { ...installed, enabled: true }],
    }));
    return this.listPlugins();
  }

  async setPluginEnabled(name: string, enabled: boolean): Promise<PluginInfo[]> {
    const plugin = await this.findPlugin(name);
    await this.catalog.store.update((ext) => ({
      ...ext,
      plugins: ext.plugins.map((p) => (p.name === plugin ? { ...p, enabled: enabled === true } : p)),
    }));
    if (enabled !== true) await this.connectors.closeMatching(`plugin/${plugin}/`);
    return this.listPlugins();
  }

  async removePlugin(name: string): Promise<PluginInfo[]> {
    const plugin = await this.findPlugin(name);
    const prefix = `plugin/${plugin}/`;
    await this.connectors.closeMatching(prefix);
    for (const def of await this.definitions()) {
      if (def.plugin === plugin) await this.options.secrets.delete(connectorOAuthSecretName(def.id));
    }
    await deletePlugin(this.dataDir, plugin);
    await this.catalog.store.update((ext) => ({
      ...ext,
      plugins: ext.plugins.filter((p) => p.name !== plugin),
      disabledSkills: ext.disabledSkills.filter((s) => !s.startsWith(prefix)),
      disabledConnectors: ext.disabledConnectors.filter((c) => !c.startsWith(prefix)),
    }));
    return this.listPlugins();
  }

  /** What an open task is called now, for a client that has only its id; empty for one that is not open or has no title yet. */
  sessionTitle(id: string): string {
    return this.live.get(id)?.session.summary.title ?? "";
  }

  /** Stops every running session and connector, for shutdown. */
  dispose(): void {
    for (const clone of this.clones.values()) clone.abort();
    for (const [id, live] of this.live) {
      live.session.dispose();
      live.running?.abort();
      this.settleWaiting(id, "deny");
    }
    void this.connectors.closeAll();
  }

  /** An absolute path inside a project folder, for clients that hand files to the OS. */
  async resolveWorkspacePath(workspace: string, rel: string): Promise<string> {
    await this.browserFor(workspace);
    const ws = new Workspace(path.resolve(String(workspace)));
    const abs = ws.resolve(String(rel) || ".");
    if (!(await ws.contains(abs))) throw new Error("That path is outside the project folder.");
    return abs;
  }

  /** Only folders the user picked for a task can be browsed. */
  private async browserFor(workspace: string): Promise<WorkspaceBrowser> {
    const dir = path.resolve(String(workspace));
    const settings = await this.settings.get();
    const known =
      settings.lastWorkspace === dir ||
      settings.projects.some((p) => p.path === dir) ||
      [...this.live.values()].some((l) => l.session.summary.workspace === dir || l.session.worktree?.path === dir) ||
      (await listSessions(this.dataDir)).some((s) => s.workspace === dir || s.worktree?.path === dir);
    if (!known) throw new Error("That folder is not one of your project folders.");
    return new WorkspaceBrowser(new Workspace(dir));
  }

  private async get(id: string): Promise<LiveSession> {
    if (this.deleted.has(id)) throw new Error("That session no longer exists.");
    const live = this.live.get(id);
    if (live) return live;
    let loading = this.loading.get(id);
    if (!loading) {
      loading = this.resume(id).finally(() => this.loading.delete(id));
      this.loading.set(id, loading);
    }
    return loading;
  }

  private async resume(id: string): Promise<LiveSession> {
    const meta = await readSessionMeta(this.dataDir, id);
    if (!meta) throw new Error("That session no longer exists.");
    const sessionDir = path.join(sessionsDir(this.dataDir), meta.id);
    const specs = await loadToolSnapshot(sessionDir);
    const capabilities = await loadCapabilities(sessionDir);
    return this.start(await this.settings.get(), meta.provider, meta.model, { resumeSessionId: id, workspace: meta.workspace }, specs, capabilities, []);
  }

  private async start(
    settings: Settings,
    provider: ProviderId,
    model: string,
    target: { workspace: string; resumeSessionId?: string; worktree?: Worktree },
    connectorSpecs: readonly ConnectorToolSpec[],
    capabilities: readonly Capability[],
    unavailableConnectors: { name: string; detail: string }[],
  ): Promise<LiveSession> {
    const ref = { id: "" };
    const { workspace } = target;
    const call = (spec: ConnectorToolSpec, input: Record<string, unknown>, signal?: AbortSignal) => this.callConnector(spec, input, signal);
    const session = await AgentSession.create({
      ...target,
      tools: [...this.builtInTools(capabilities), ...connectorSpecs.map((spec) => connectorTool(spec, call))],
      systemPrompt: this.options.systemPrompt,
      subAgentPrompt: this.options.subAgentPrompt,
      environment: this.options.environment && ((context) => this.options.environment?.(workspace, context) ?? Promise.resolve("")),
      model: this.modelFor(provider, model),
      contextWindow: settings.providers[provider].contextWindow,
      sandbox: settings.sandbox ? await this.sandbox : null,
      dataDir: this.dataDir,
      permissionMode: settings.permissionMode,
      rules: { remembered: await this.rules.of(workspace), remember: (rule) => void this.rules.add(workspace, rule) },
      memory: {
        load: async () => ((await this.settings.get()).memory ? this.memory.of(workspace) : []),
        save: async (note, everywhere, replaces) => {
          if (!(await this.settings.get()).memory) throw new Error("Memory is turned off in Settings, so the note was not kept.");
          if (replaces !== undefined && !(await this.memory.of(workspace)).some((m) => m.id === replaces)) {
            throw new Error(`There is no note ${replaces} to replace. Leave out replaces to keep this as a new note.`);
          }
          return this.memory.save({ text: note, project: everywhere ? null : workspace }, replaces ?? null);
        },
      },
      hooks: sessionHooks(this.hooks, { sessionId: () => ref.id, project: workspace, cwd: target.worktree?.path ?? workspace }),
      approver: this.approverFor(ref),
      onEvent: (event) => this.options.emit({ type: "agent", sessionId: ref.id, event }),
      describeMention: (mention) => this.describeMention(mention, connectorSpecs),
    });
    ref.id = session.id;
    const live: LiveSession = { session, running: null, ended: Promise.resolve(), unavailableConnectors };
    this.live.set(session.id, live);
    return live;
  }

  /** Connects every enabled connector; those that fail are left out of the session and reported. */
  private async connectorToolsForNewSession(): Promise<{
    specs: ConnectorToolSpec[];
    unavailable: { name: string; detail: string }[];
  }> {
    const enabled = (await this.definitions()).filter((d) => d.enabled);
    const results = await Promise.all(
      enabled.map((def) =>
        this.connectors.tools(def).then(
          (tools) => ({ def, tools, error: null }),
          (err: Error) => ({ def, tools: [], error: err.message }),
        ),
      ),
    );
    const taken = new Set(this.builtInTools(["browser", "computer"]).map((t) => t.name));
    const specs: ConnectorToolSpec[] = [];
    const unavailable: { name: string; detail: string }[] = [];
    for (const { def, tools, error } of results) {
      if (error !== null) unavailable.push({ name: def.name, detail: error || "It needs a sign-in: use Sign in under Customize → Connectors." });
      else specs.push(...connectorToolSpecs(def, tools, taken));
    }
    return { specs, unavailable };
  }

  /** What the model is told about a connector or plugin the user mentioned with @. */
  private async describeMention(mention: Extract<MentionInput, { name: string }>, specs: readonly ConnectorToolSpec[]): Promise<string | null> {
    const usesOf = (def: ConnectorDefinition) => {
      const own = specs.filter((s) => s.connectorId === def.id).map((s) => s.name);
      return own.length > 0
        ? `use its tools: ${own.slice(0, 30).join(", ")}${own.length > 30 ? ", …" : ""}`
        : "it has no tools of its own in this task: see them with connector_list and call them with connector_call";
    };
    const defs = (await this.definitions()).filter((d) => d.enabled);
    if (mention.kind === "connector") {
      const def = defs.find((d) => d.name.toLowerCase() === mention.name.toLowerCase());
      return def ? usesOf(def) : null;
    }
    if (mention.kind !== "plugin") return null;
    const plugin = (await this.listPlugins()).find((p) => p.name === mention.name && p.enabled);
    if (!plugin) return null;
    const parts = [
      plugin.skills.length > 0 ? `its skills, which the skill tool loads: ${plugin.skills.join(", ")}` : "",
      ...defs.filter((d) => d.plugin === plugin.name).map((d) => `its connector ${d.name}: ${usesOf(d)}`),
    ].filter(Boolean);
    return parts.length > 0 ? parts.join("; ") : "it brings nothing this task can use";
  }

  /** Sorted by name: the tool list is part of the cached prompt prefix and must not change order. */
  private builtInTools(capabilities: readonly Capability[]): Tool[] {
    return [
      ...defaultTools(webTools(async () => (await this.settings.get()).webSearch)),
      ...connectorControlTools(this.control),
      ...(capabilities.includes("browser") ? browserTools(this.options.browser ?? unavailableBrowser) : []),
      ...(capabilities.includes("computer") ? computerTools(this.options.computer ?? unavailableComputer) : []),
      ...(this.options.tools ?? []),
    ].sort((a, b) => a.name.localeCompare(b.name));
  }

  private async callConnector(spec: ConnectorToolSpec, input: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const def = (await this.definitions()).find((d) => d.id === spec.connectorId);
    if (!def?.enabled) throw new ToolError(`The ${spec.connector} connector was removed or turned off, so its tools no longer run.`);
    return this.callOn(def, spec.tool, input, signal);
  }

  private async callConnectorByName(name: string, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    const defs = await this.definitions();
    const def = defs.find((d) => d.name.toLowerCase() === name.toLowerCase()) ?? defs.find((d) => d.id === name);
    if (!def) {
      const names = defs.filter((d) => d.enabled).map((d) => d.name);
      throw new ToolError(`There is no connector named ${name}.${names.length ? ` There are: ${names.join(", ")}.` : " Add one with connector_add."}`);
    }
    if (!def.enabled) throw new ToolError(`The ${def.name} connector is turned off in Customize → Connectors.`);
    return this.callOn(def, tool, args, signal);
  }

  private async callOn(def: ConnectorDefinition, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    try {
      return await this.connectors.call(def, tool, args, signal);
    } catch (err) {
      if (err instanceof ConnectorError && err.code === "auth") {
        throw new ToolError(`${def.name} needs a sign-in. Call connector_add with the name ${def.name} to sign in.`);
      }
      throw err;
    }
  }

  private async addConnectorForAgent(input: ConnectorAddInput, signal?: AbortSignal): Promise<string> {
    const transport = input.transport ?? (input.url ? "http" : "stdio");
    const sameName = (d: ConnectorDefinition) => d.name.toLowerCase() === input.name.toLowerCase();
    const existing = (await this.definitions()).find(sameName);
    const changed = existing && ((input.url ?? existing.url) !== existing.url || (input.command ?? existing.command) !== existing.command);
    if (!existing || (changed && !existing.plugin)) {
      const keep = (names: string[]) => Object.fromEntries(names.map((n) => [n, null]));
      await this.saveConnector(
        {
          name: existing?.name ?? input.name,
          transport,
          command: input.command ?? null,
          args: input.args ?? [],
          url: input.url ?? null,
          env: { ...keep(existing ? Object.keys(existing.env) : []), ...input.env },
          headers: { ...keep(existing ? Object.keys(existing.headers) : []), ...input.headers },
        },
        existing?.id ?? null,
      );
    }
    if (existing && !existing.enabled) await this.setConnectorEnabled(existing.id, true);
    const def = (await this.definitions()).find(sameName);
    if (!def) throw new ToolError(`${input.name} could not be saved.`);

    let tools: McpTool[];
    try {
      tools = await this.connectors.tools(def, true);
    } catch (err) {
      if (!(err instanceof ConnectorError && err.code === "auth")) throw new ToolError(`Could not connect to ${def.name}: ${(err as Error).message}`);
      const { openExternal } = this.options;
      if (!openExternal) throw new ToolError(`${def.name} needs a sign-in, and this app cannot open a browser for it.`);
      try {
        tools = await this.connectors.signIn(def, openExternal, signal);
      } catch (failure) {
        throw new ToolError(`Signing in to ${def.name} did not finish: ${(failure as Error).message}`);
      }
    }
    return (
      `${def.name} is connected and saved in Customize → Connectors; new tasks get its tools as tools of their own. ` +
      `In this task, call them with connector_call and connector "${def.name}".\n\n${describeTools(tools)}`
    );
  }

  private async describeConnectors(): Promise<string> {
    const enabled = (await this.definitions()).filter((d) => d.enabled);
    if (enabled.length === 0) return "There are no connectors. Add one with connector_add.";
    const sections = await Promise.all(
      enabled.map(async (def) => {
        try {
          const tools = await this.connectors.tools(def);
          return `## ${def.name} (connected)\n${describeTools(tools)}`;
        } catch (err) {
          const why = err instanceof ConnectorError && err.code === "auth" ? "needs a sign-in: call connector_add with its name" : (err as Error).message;
          return `## ${def.name} (not connected: ${why})`;
        }
      }),
    );
    return sections.join("\n\n");
  }

  /** The catalog's connectors, noting their ids by name on the way. */
  private async definitions(): Promise<ConnectorDefinition[]> {
    const defs = await this.catalog.connectors();
    this.connectorIds = new Map(defs.map((d) => [d.name.toLowerCase(), d.id] as const).reverse());
    return defs;
  }

  private async connectorInfo(def: ConnectorDefinition): Promise<ConnectorInfo> {
    return {
      id: def.id,
      name: def.name,
      transport: def.transport,
      command: def.command,
      args: def.args,
      url: def.url,
      envNames: Object.keys(def.env),
      headerNames: Object.keys(def.headers),
      enabled: def.enabled,
      plugin: def.plugin,
      signedIn: (await this.catalog.oauthStore(def.id).load()).tokens !== undefined,
      status: this.connectors.status(def.id),
    };
  }

  private async findSkill(id: string): Promise<Skill> {
    const skill = (await this.catalog.skills(null)).find((s) => s.id === String(id));
    if (!skill) throw new Error("That skill no longer exists.");
    return skill;
  }

  private async findConnector(id: string): Promise<ConnectorDefinition> {
    const def = (await this.definitions()).find((d) => d.id === String(id));
    if (!def) throw new Error("That connector no longer exists.");
    return def;
  }

  private async findPlugin(name: string): Promise<string> {
    const plugin = (await this.catalog.store.get()).plugins.find((p) => p.name === String(name));
    if (!plugin) throw new Error("That plugin is not installed.");
    return plugin.name;
  }

  /**
   * Key, endpoint and effort are read on every turn, so changing them in Settings applies at
   * once. While they stay the same the client is kept, because it remembers what the endpoint
   * turned out not to accept.
   */
  private modelFor(provider: ProviderId, model: string): ModelClient {
    if (this.options.createModel) return this.options.createModel(provider, model);
    let kept: { key: string; client: ModelClient } | null = null;
    return {
      provider,
      name: model,
      // The client itself is made at the first turn, when the key is read; what is known of the model does not wait for it.
      ...modelFacts(provider, model),
      turn: async (request: ModelTurnRequest) => {
        const credentials = await this.credentialsFor(provider, null);
        if (!credentials) {
          throw new MissingKeyError(
            provider === "gateway" ? `Not signed in to ${this.providerName(provider)}.` : `No ${PROVIDER_NAMES[provider]} API key is saved.`,
          );
        }
        const settings = await this.settings.get();
        const { apiKey, baseURL } = credentials;
        const key = JSON.stringify([apiKey, baseURL, settings.effort]);
        if (kept?.key !== key) kept = { key, client: createModelClient({ provider, model, effort: settings.effort, ...credentials }) };
        return kept.client.turn(request);
      },
    };
  }

  private approverFor(ref: { id: string }): Approver {
    return (request) =>
      new Promise<PermissionDecision>((resolve) => {
        const requestId = randomUUID();
        this.waiting.set(requestId, { requestId, request, sessionId: ref.id, resolve });
        this.options.emit({ type: "permission_request", sessionId: ref.id, requestId, request });
      });
  }

  private settleWaiting(sessionId: string, decision: PermissionDecision): void {
    for (const waiting of [...this.waiting.values()]) {
      if (waiting.sessionId === sessionId) void this.answerPermission(waiting.requestId, decision);
    }
  }

  private finish(live: LiveSession, result: RunResult | null, error: RunError | null): void {
    live.running = null;
    this.settleWaiting(live.session.id, "deny");
    this.options.emit({ type: "run_end", sessionId: live.session.id, result, error });
    this.options.emit({ type: "session_updated", session: live.session.summary });
  }

  private view(live: LiveSession): SessionView {
    const { session } = live;
    return {
      ...session.summary,
      provider: session.provider,
      model: session.model,
      permissionMode: session.permissions.mode,
      busy: live.running !== null,
      items: session.items(),
      todos: session.checklist,
      pendingPermissions: [...this.waiting.values()]
        .filter((w) => w.sessionId === session.id)
        .map(({ requestId, request }) => ({ requestId, request })),
      unavailableConnectors: live.unavailableConnectors,
      spending: session.spending,
      queued: session.queued,
      contextTokens: session.contextTokens,
      contextWindow: session.contextWindow,
    };
  }
}

function changesBrowser(session: AgentSession): WorkspaceBrowser {
  return new WorkspaceBrowser(new Workspace(session.place.dir), session.place);
}

function inRepo(state: RepoState | null): RepoState {
  if (!state) throw new Error("This folder is not in a git repository.");
  return state;
}

function checkedPaths(paths: string[] | null): string[] | null {
  if (paths === null || paths === undefined) return null;
  if (!Array.isArray(paths)) throw new Error("The files to commit are a list of paths.");
  return paths.map(String);
}

function secretName(provider: ProviderId): string {
  return `${provider}.apiKey`;
}

/** Provider ids arrive from clients, and become secret names and settings keys. */
function knownProvider(provider: ProviderId): ProviderId {
  if (!PROVIDERS.includes(provider)) throw new Error(`Unknown provider ${String(provider)}.`);
  return provider;
}

function describeTools(tools: readonly McpTool[]): string {
  if (tools.length === 0) return "It has no tools.";
  return tools
    .map((tool) => {
      const { $schema: _ignored, ...schema } = tool.inputSchema as Record<string, unknown>;
      const readOnly = tool.annotations?.readOnlyHint === true ? " (read-only)" : "";
      return `- ${tool.name}${readOnly}: ${tool.description ?? tool.title ?? ""}\n  input schema: ${JSON.stringify(schema)}`;
    })
    .join("\n");
}

function toggled(list: readonly string[], id: string, include: boolean): string[] {
  const rest = list.filter((item) => item !== id);
  return include ? [...rest, id] : rest;
}

async function existingFolder(folder: string): Promise<string> {
  const dir = path.resolve(String(folder));
  const info = await stat(dir).catch(() => null);
  if (!info?.isDirectory()) throw new Error(`${dir} is not a folder.`);
  return dir;
}

function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}
