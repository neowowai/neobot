import { randomUUID } from "node:crypto";
import { access, mkdir, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type {
  AgentEvent,
  MessageAttachment,
  MessageExtras,
  PermissionMode,
  RunResult,
  SessionSummary,
  Spending,
  StopReason,
  TodoItem,
  TranscriptItem,
  Usage,
} from "@neobot/protocol";
import { z } from "zod";
import {
  attachedPaths,
  hasDocuments,
  hasExtras,
  isLeftOutDocument,
  type MentionDescriber,
  parseAttachmentNote,
  prepareExtras,
  withoutDocuments,
} from "./attachments";
import { BackgroundJobs } from "./background";
import { CheckpointStore } from "./checkpoints";
import {
  COMPACT_AT,
  DEFAULT_CONTEXT_WINDOW,
  estimateTextTokens,
  estimateTokens,
  renderTranscript,
  SUMMARY_PROMPT,
  summaryFrom,
  summaryMessage,
  summaryOf,
  withSummaryPrompt,
} from "./compaction";
import { commandNote, findCommands, isCommandNote } from "./commands";
import { sessionSkills } from "./extensions";
import type { SessionHooks, ToolCall } from "./hooks";
import { memoryBlock, type SessionMemory } from "./memory";
import type { Skill } from "./extensions/skills";
import { isContextOverflow, isRejectedRequest, isStaleThinking } from "./model/errors";
import type { Message, ModelClient, ToolResultBlock, ToolSpec } from "./model/types";
import { type Approver, PermissionPolicy } from "./permissions";
import type { RepoPlace, Worktree } from "./repo";
import { type CommandSandbox, credentialPaths, protectedPaths, worktreeLimits } from "./sandbox";
import { environmentContext, SYSTEM_PROMPT } from "./prompt";
import { readSessionMeta, type SessionMeta, sessionsDir, summaryOfMeta, titleFrom, writeSessionMeta } from "./sessions";
import { defaultTools } from "./tools";
import { forSubAgents, SUBAGENT_PROMPT } from "./tools/agent";
import { isPlanNote, PLAN_APPROVED, PLAN_MODE_OFF, PLAN_MODE_ON, PLAN_MODE_SUBAGENT, PRESENT_PLAN, saysPlanModeOn } from "./tools/plan";
import { type Tool, type ToolAccess, type ToolContext, ToolError } from "./tools/types";
import { Transcript } from "./transcript";
import { Workspace } from "./workspace";

type ToolUseBlock = Anthropic.Beta.BetaToolUseBlock;
type ToolItem = Extract<TranscriptItem, { type: "tool" }>;

export interface AgentSessionOptions {
  model: ModelClient;
  /** Absolute path of the directory the agent works in. Optional when resuming: the saved one is used. */
  workspace?: string;
  /** For a new session: the git worktree it works in instead of `workspace`, which stays the project it belongs to. */
  worktree?: Worktree;
  permissionMode?: PermissionMode;
  /** Asked when a call needs approval; without one, such calls are refused. */
  approver?: Approver;
  onEvent?: (event: AgentEvent) => void;
  tools?: Tool[];
  /** Skills the session offers; by default those found for its workspace in the data folder. */
  skills?: readonly Skill[];
  /** Says what a connector or plugin the user mentioned with @ is, for the model. */
  describeMention?: MentionDescriber;
  maxTurns?: number;
  /** Tokens the model's context holds, when the user has said; otherwise what the model client knows. */
  contextWindow?: number | null;
  /** Holds the session's commands in; without one they run as the user. */
  sandbox?: CommandSandbox | null;
  /** The notes kept from earlier tasks, and where a new one goes. */
  memory?: SessionMemory;
  /** The user's hooks, asked around every tool call and when a message has been answered. */
  hooks?: SessionHooks;
  /** What the user always allows in this workspace, and where a new "always allow" is kept. */
  rules?: { remembered: readonly string[]; remember(rule: string): void };
  dataDir?: string;
  resumeSessionId?: string;
  /**
   * For a host that puts the agent to other work than NeoBot's: the system prompt, and the one its
   * sub-agents get, in place of NeoBot's own. Each must be the same text on every request of a
   * session, since it heads the cached prefix; what varies goes in `environment`.
   */
  systemPrompt?: string;
  subAgentPrompt?: string;
  /**
   * The preamble of the first message and of every summary, in place of the workspace description.
   * It is given the session's skills and the notes kept from earlier tasks, already formatted.
   */
  environment?: (context: { skills: readonly Skill[]; memory: string }) => Promise<string>;
}

/** What a sub-agent has of its lead's: one set of rules, one undo, one workspace, and the commands left running. */
interface Shared {
  permissions: PermissionPolicy;
  checkpoints: CheckpointStore;
  background: BackgroundJobs;
  workspace: Workspace;
}

const MAX_SUBAGENT_TURNS = 100;
/** Sub-agents working at once; more wait their turn. */
const MAX_SUBAGENTS = 4;

const DEFAULT_MAX_TURNS = 200;
const MAX_TOOL_OUTPUT_CHARS = 30_000;
const KEPT_HEAD_CHARS = 20_000;
const KEPT_TAIL_CHARS = 5_000;

/** Shown as the checklist, not as a transcript row. */
const TODO_TOOL = "todo_write";

const SESSION_ENDED = "Not run: the session ended before this call ran.";

const TRUNCATED_TOOL_CALL =
  "This tool call was cut off at the output length limit, so it was not run. " +
  "Split the work into smaller steps, for example several edit_file calls instead of one large write_file.";

export function defaultDataDir(): string {
  return process.env.NEOBOT_HOME ?? path.join(os.homedir(), ".neobot");
}

/**
 * The app was called Twin and kept its data in `~/.twin`. Moves that folder to the default
 * data folder once, when only the old one exists. Returns whether it moved anything.
 */
export async function migrateLegacyDataDir(home = os.homedir()): Promise<boolean> {
  if (process.env.NEOBOT_HOME) return false;
  const legacy = path.join(home, ".twin");
  const target = path.join(home, ".neobot");
  const exists = (p: string) => access(p).then(() => true, () => false);
  if ((await exists(target)) || !(await exists(legacy))) return false;
  await rename(legacy, target);
  return true;
}

type Prepared =
  | { kind: "run"; block: ToolUseBlock; tool: Tool; input: unknown; access: ToolAccess }
  | { kind: "refused"; block: ToolUseBlock; message: string };

export class AgentSession {
  readonly permissions: PermissionPolicy;
  private readonly workspace: Workspace;
  private readonly checkpoints: CheckpointStore;
  private readonly background: BackgroundJobs;
  private readonly systemPrompt: string;
  private client: ModelClient;
  private readonly spent: Spending;
  private subAgents = 0;
  private readonly subAgentQueue: (() => void)[] = [];
  private readonly readFiles = new Map<string, number>();
  private readonly todos: TodoItem[] = [];
  private readonly tools: Map<string, Tool>;
  private readonly toolSpecs: ToolSpec[];
  private readonly onEvent: (event: AgentEvent) => void;
  private busy = false;
  private readonly queue: { id: string; prompt: string; extras?: MessageExtras }[] = [];
  /** Where what the model is sent begins: the last summary, or the first message. */
  private contextStart: number;
  private readonly summaries: Set<number>;
  /** Tokens the system prompt and the tools take in every request, roughly. */
  private readonly fixedTokens: number;
  private usedTokens: number;
  private windowOverride: number | null;
  private sandbox: CommandSandbox | null;
  private readonly dataDir: string;
  private readonly ownData: Workspace;
  private readonly ownSkills: Workspace;
  private readonly ownSecrets: Workspace;
  /** Whether the model was last told that plan mode is on. */
  private toldPlanning: boolean;

  private constructor(
    private readonly options: AgentSessionOptions,
    private meta: SessionMeta,
    readonly sessionDir: string,
    private readonly transcript: Transcript,
    private readonly messages: Message[],
    summaries: readonly number[],
    private readonly skills: readonly Skill[],
    /** Set for a sub-agent, which then works under its lead's rules. */
    private readonly lead: Shared | null = null,
  ) {
    const root = meta.worktree?.path ?? meta.workspace;
    const guarded = [...protectedPaths(root), ...(meta.worktree ? worktreeLimits(meta.worktree).protected : [])];
    this.workspace = lead?.workspace ?? new Workspace(root, [sessionDir, ...skills.map((s) => s.path)], guarded);
    this.permissions =
      lead?.permissions ?? new PermissionPolicy(meta.permissionMode ?? options.permissionMode ?? "ask", options.rules?.remembered, options.rules?.remember);
    this.checkpoints = lead?.checkpoints ?? new CheckpointStore();
    this.background = lead?.background ?? new BackgroundJobs();
    this.systemPrompt = lead ? (options.subAgentPrompt ?? SUBAGENT_PROMPT) : (options.systemPrompt ?? SYSTEM_PROMPT);
    this.client = options.model;
    this.spent = structuredClone(meta.spending ?? { usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, usd: 0, partial: false });
    const tools = options.tools ?? defaultTools();
    this.tools = new Map(tools.map((t) => [t.name, t]));
    this.toolSpecs = tools.map(toToolSpec);
    this.onEvent = options.onEvent ?? (() => {});
    this.summaries = new Set(summaries);
    this.contextStart = summaries.at(-1) ?? 0;
    this.windowOverride = options.contextWindow ?? null;
    this.sandbox = options.sandbox ?? null;
    this.dataDir = options.dataDir ?? defaultDataDir();
    this.ownData = new Workspace(this.dataDir);
    this.ownSkills = new Workspace(path.join(this.dataDir, "skills"));
    this.ownSecrets = new Workspace(path.join(this.dataDir, "secrets.json"));
    this.toldPlanning = lastToldPlanning(messages);
    this.fixedTokens = estimateTextTokens(this.systemPrompt + JSON.stringify(this.toolSpecs));
    this.usedTokens = this.fixedTokens + estimateTokens(this.context());
    this.todos.push(...lastChecklist(messages));
    for (const message of messages) {
      if (message.role !== "user" || typeof message.content === "string") continue;
      for (const block of message.content ?? []) {
        if (block.type === "text") for (const attached of attachedPaths(block.text)) this.workspace.allowRead(attached);
      }
    }
  }

  static async create(options: AgentSessionOptions): Promise<AgentSession> {
    const home = options.dataDir ?? defaultDataDir();
    const resumeId = options.resumeSessionId;
    const id = resumeId ?? randomUUID();
    const sessionDir = path.join(sessionsDir(home), id);
    const transcript = new Transcript(sessionDir);
    const { messages, summaries } = resumeId ? await transcript.load() : { messages: [], summaries: [] };
    if (resumeId && messages.length === 0) throw new Error(`No saved session ${id} in ${home}.`);

    const saved = resumeId ? await readSessionMeta(home, id) : null;
    const workspace = options.workspace ?? saved?.workspace;
    if (!workspace) throw new Error("A new session needs a workspace directory.");
    const worktree = saved ? saved.worktree : options.worktree;
    const now = new Date().toISOString();
    const meta: SessionMeta = {
      id,
      title: saved?.title ?? titleFrom(firstPrompt(messages)),
      workspace,
      provider: options.model.provider,
      model: options.model.name,
      createdAt: saved?.createdAt ?? now,
      updatedAt: saved?.updatedAt ?? now,
      archived: saved?.archived ?? false,
      permissionMode: saved?.permissionMode,
      ...(worktree && { worktree }),
      spending: saved?.spending,
    };
    await mkdir(sessionDir, { recursive: true });
    const skills = options.skills ?? (await sessionSkills(home, worktree?.path ?? workspace));

    const unanswered = unansweredToolCalls(messages);
    if (unanswered.length > 0) {
      const closing: Message = { role: "user", content: unanswered.map((b) => errorResult(b.id, SESSION_ENDED)) };
      messages.push(closing);
      await transcript.append(closing);
    }
    return new AgentSession(options, meta, sessionDir, transcript, messages, summaries, skills);
  }

  get id(): string {
    return this.meta.id;
  }

  get summary(): SessionSummary {
    return summaryOfMeta(this.meta);
  }

  /** Renames or archives the session; when it was last worked on stays as it is. */
  async updateMeta(patch: { title?: string; archived?: boolean }): Promise<SessionSummary> {
    this.meta = { ...this.meta, ...patch };
    await this.saveMeta();
    return this.summary;
  }

  /** Saves the session's meta with the permission mode it is in now, which a reopened session starts in. */
  async saveMeta(): Promise<void> {
    this.meta = { ...this.meta, permissionMode: this.permissions.mode, spending: structuredClone(this.spent) };
    await writeSessionMeta(this.sessionDir, this.meta);
  }

  /**
   * Takes a message while another is being worked on. It reaches the model with the next tool
   * results, or after the reply when no tools are running. False when the session is idle.
   */
  enqueue(id: string, prompt: string, extras?: MessageExtras): boolean {
    if (!this.busy) return false;
    this.queue.push({ id, prompt, extras });
    return true;
  }

  withdraw(id: string): boolean {
    const index = this.queue.findIndex((q) => q.id === id);
    if (index === -1) return false;
    this.queue.splice(index, 1);
    return true;
  }

  get queued(): { id: string; text: string }[] {
    return this.queue.map(({ id, prompt }) => ({ id, text: prompt }));
  }

  get model(): string {
    return this.client.name;
  }

  get provider(): ModelClient["provider"] {
    return this.client.provider;
  }

  /** The folder the session works in, and for a worktree where its git directories were when it was made. */
  get place(): RepoPlace {
    const { worktree } = this.meta;
    return worktree ? { dir: worktree.path, gitDir: worktree.gitDir, commonDir: worktree.commonDir } : { dir: this.workspace.root };
  }

  get worktree(): Worktree | undefined {
    return this.meta.worktree;
  }

  /**
   * Asks the session's model one thing outside the conversation. Nothing of it is kept but
   * what it cost.
   */
  async aside(system: string, prompt: string, signal?: AbortSignal): Promise<string> {
    const turn = await this.client.turn({ system, tools: [], messages: [{ role: "user", content: prompt }], signal, onEvent: () => {} });
    this.record(turn.usage);
    await this.saveMeta().catch(() => {});
    return textOf(turn.content).trim();
  }

  /** Each file the agent's file tools changed, with its content before the first change. */
  originals(): Map<string, Buffer | null> {
    return this.checkpoints.originals();
  }

  /** The agent's latest checklist for the current task. */
  get checklist(): TodoItem[] {
    return this.todos.map((t) => ({ ...t }));
  }

  /** Every message of the session; the model is sent `context()`. */
  get history(): readonly Message[] {
    return this.messages;
  }

  /** What the model is sent: the conversation, or its last summary and what came after. */
  context(): Message[] {
    return this.messages.slice(this.contextStart);
  }

  /** Tokens the conversation takes of the model's context, as last reported or else estimated. */
  get contextTokens(): number {
    return this.usedTokens;
  }

  get contextWindow(): number {
    return this.windowOverride ?? this.client.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  }

  /** Ends what the session left running. For shutdown, and before the session is deleted. */
  dispose(): void {
    this.background.stopAll();
  }

  /** What the session has used since it began. */
  get spending(): Spending {
    return structuredClone(this.spent);
  }

  /** Indexes in `history` of the messages that are summaries. */
  get summaryIndexes(): number[] {
    return [...this.summaries].sort((a, b) => a - b);
  }

  /**
   * Goes on with another model. Thinking is tied to the model that did it, and another
   * provider's reasoning is of no use to this one, so the conversation is first summarized by
   * the model it has and the new one starts from the summary. Throws, changing nothing, when
   * no summary could be made.
   */
  async switchModel(model: ModelClient, contextWindow: number | null, signal?: AbortSignal): Promise<RunResult> {
    if (this.busy) throw new Error("This session is already working on a message.");
    this.busy = true;
    try {
      const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      const result = (stopReason: StopReason): RunResult => ({ sessionId: this.id, stopReason, finalText: "", turns: 0, usage });
      if (model.provider === this.client.provider && model.name === this.client.name) return result("end_turn");
      if (this.messages.length - this.contextStart >= 2 && !(await this.compact(signal, usage, { midTask: false }))) {
        if (signal?.aborted) return result("aborted");
        throw new Error(`The conversation could not be summarized for ${model.name}, so the task stays on ${this.client.name}.`);
      }
      this.client = model;
      this.windowOverride = contextWindow;
      this.meta = { ...this.meta, provider: model.provider, model: model.name };
      await this.saveMeta();
      return result("end_turn");
    } finally {
      this.busy = false;
      this.queue.length = 0;
    }
  }

  /** Takes effect with the next command. */
  setSandbox(sandbox: CommandSandbox | null): void {
    this.sandbox = sandbox;
  }

  /** Null goes back to what the model client knows. */
  setContextWindow(tokens: number | null): void {
    this.windowOverride = tokens;
  }

  /** Summarizes the conversation now, as the user asked, whatever its length. */
  async compactNow(signal?: AbortSignal): Promise<RunResult> {
    if (this.busy) throw new Error("This session is already working on a message.");
    if (this.context().length < 2) throw new Error("There is nothing to summarize yet.");
    this.busy = true;
    try {
      const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      await this.compact(signal, usage, { midTask: false });
      return { sessionId: this.id, stopReason: signal?.aborted ? "aborted" : "end_turn", finalText: "", turns: 0, usage };
    } finally {
      this.busy = false;
      this.queue.length = 0;
    }
  }

  undo(): Promise<{ label: string; files: string[] } | null> {
    return this.checkpoints.undoLast();
  }

  /** `extras` are the user's attachments and @ mentions; with them the prompt may be empty. */
  async send(prompt: string, signal?: AbortSignal, extras?: MessageExtras): Promise<RunResult> {
    if (this.busy) throw new Error("This session is already working on a message.");
    this.busy = true;
    try {
      const { content, label } = await this.userContent(prompt, extras);
      this.meta = {
        ...this.meta,
        title: this.meta.title || titleFrom(label),
        model: this.client.name,
        updatedAt: new Date().toISOString(),
      };
      await this.saveMeta();
      const result = await this.run(label, content, signal);
      if (!this.lead && result.stopReason === "end_turn") {
        const failed = await this.options.hooks?.taskDone(result.finalText, signal);
        if (failed) this.onEvent({ type: "notice", message: failed });
      }
      return result;
    } finally {
      // What the run used, and the mode it ended in: an approved plan ends plan mode, "allow all edits" turns on auto-edit.
      await this.saveMeta().catch(() => {});
      this.busy = false;
      // Whatever still waits never reached the model; the client still has it.
      this.queue.length = 0;
    }
  }

  /** A user's message as content blocks, and a name for it: its text, or what came with it. */
  private async userContent(
    prompt: string,
    extras: MessageExtras | undefined,
  ): Promise<{ content: Anthropic.Beta.BetaContentBlockParam[]; label: string }> {
    const prepared = hasExtras(extras)
      ? await prepareExtras(extras ?? {}, {
          workspace: this.workspace,
          sessionDir: this.sessionDir,
          skills: this.skills,
          describe: this.options.describeMention,
        })
      : null;
    if (prompt.trim() === "" && !prepared?.note) throw new Error("There is nothing to send.");
    for (const granted of prepared?.grants ?? []) this.workspace.allowRead(granted);
    const content: Anthropic.Beta.BetaContentBlockParam[] = [...(prepared?.documents ?? [])];
    if (prompt.trim() !== "") content.push({ type: "text", text: prompt });
    // A sub-agent's task is written by its lead, not typed by the user: it is never a command.
    const command = this.lead ? null : commandNote(await findCommands(this.dataDir, this.workspace.root), prompt);
    if (command) content.push({ type: "text", text: command });
    content.push(...(prepared?.images ?? []));
    if (prepared?.note) content.push({ type: "text", text: prepared.note });
    // The system prompt never changes, so the mode travels with the message: each one while planning, and one when it ends.
    const planning = this.permissions.mode === "plan";
    if (planning) content.push({ type: "text", text: this.lead ? PLAN_MODE_SUBAGENT : PLAN_MODE_ON });
    else if (this.toldPlanning) content.push({ type: "text", text: PLAN_MODE_OFF });
    this.toldPlanning = planning;
    return { content, label: prompt.trim() || (prepared?.title ?? "") };
  }

  /**
   * The waiting messages as content for the model, in order, and the first one's name. A PDF
   * goes as a file to read, not as a document: one the provider refused could not be taken
   * back out of a message that also carries tool results.
   */
  private async takeQueued(): Promise<{ blocks: Anthropic.Beta.BetaContentBlockParam[]; label: string }> {
    const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
    let label = "";
    for (const waiting of this.queue.splice(0)) {
      try {
        const { content, label: name } = await this.userContent(waiting.prompt, waiting.extras);
        blocks.push(...withoutDocuments(content));
        label ||= name;
        this.onEvent({ type: "user_message", id: waiting.id, text: waiting.prompt });
      } catch (err) {
        this.onEvent({ type: "notice", message: `A message could not be sent: ${err instanceof Error ? err.message : String(err)}` });
      }
    }
    return { blocks, label };
  }

  private async environment(): Promise<string> {
    const notes = (await this.options.memory?.load().catch(() => [])) ?? [];
    if (this.options.environment) return this.options.environment({ skills: this.skills, memory: memoryBlock(notes) });
    return environmentContext(this.workspace.root, new Date(), this.skills, memoryBlock(notes));
  }

  private async run(label: string, message: Anthropic.Beta.BetaContentBlockParam[], signal: AbortSignal | undefined): Promise<RunResult> {
    // A sub-agent's changes belong to its lead's message: one undo takes them all back.
    if (!this.lead) this.checkpoints.begin(label);
    const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    // Before the new message, so the summary ends where the user's own words begin.
    if (this.nearLimit()) await this.compact(signal, usage, { midTask: false });
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (this.messages.length === 0) {
      content.push({ type: "text", text: await this.environment() });
    }
    content.push(...message);
    /**
     * History is append-only, so a PDF the provider refuses (too many pages, damaged, or a
     * service that takes no files) would fail every later request. A message with PDFs is
     * therefore held back until a model has answered it, and is saved without them otherwise.
     */
    let unproven: Anthropic.Beta.BetaContentBlockParam[] | null = hasDocuments(content) ? content : null;
    if (!unproven) await this.append({ role: "user", content });
    const settle = async (accepted: boolean) => {
      if (!unproven) return;
      const held = unproven;
      unproven = null;
      await this.append({ role: "user", content: accepted ? held : withoutDocuments(held) });
    };

    let turns = 0;
    const finish = (stopReason: StopReason, finalText = ""): RunResult => ({
      sessionId: this.id,
      stopReason,
      finalText,
      turns,
      usage,
    });

    const ask = () =>
      this.client.turn({
        system: this.systemPrompt,
        tools: this.toolSpecs,
        messages: unproven ? [...this.context(), { role: "user", content: unproven }] : this.context(),
        cacheKey: this.id,
        signal,
        onEvent: this.onEvent,
      });

    const askWithDocuments = async () => {
      try {
        return await ask();
      } catch (err) {
        if (!unproven || signal?.aborted || !isRejectedRequest(err) || isContextOverflow(err) || isStaleThinking(err)) throw err;
        await settle(false);
        this.onEvent({
          type: "notice",
          code: "documents_unsupported",
          detail: this.client.name,
          message: `${this.client.name} did not take the PDF; it was told where the file is instead.`,
        });
        return ask();
      }
    };

    const maxTurns = this.options.maxTurns ?? DEFAULT_MAX_TURNS;
    let summarizeAhead = true;
    let overflowed = false;
    while (turns < maxTurns) {
      if (signal?.aborted) {
        await settle(false);
        return finish("aborted");
      }
      // Never between a tool call and its result: only once the last message is the user's side.
      if (turns > 0 && summarizeAhead && this.messages.at(-1)?.role === "user" && this.nearLimit()) {
        summarizeAhead = await this.compact(signal, usage, { midTask: true });
        if (signal?.aborted) return finish("aborted");
      }
      let turn;
      try {
        try {
          turn = await askWithDocuments();
        } catch (err) {
          // Too long, or carrying thinking the provider no longer accepts: either way a summary is what can go on.
          if (signal?.aborted || overflowed || !(isContextOverflow(err) || isStaleThinking(err))) throw err;
          overflowed = true;
          await settle(false);
          if (!(await this.compact(signal, usage, { midTask: true, tooLong: true }))) {
            return finish(signal?.aborted ? "aborted" : "context_window_exceeded");
          }
          turn = await ask();
        }
      } catch (err) {
        await settle(false);
        if (signal?.aborted) return finish("aborted");
        throw err;
      }
      await settle(true);
      turns++;
      addUsage(usage, turn.usage);
      this.record(turn.usage);
      await this.append({ role: "assistant", content: turn.content });
      const reported = turn.usage.inputTokens + turn.usage.cacheReadTokens + turn.usage.cacheWriteTokens + turn.usage.outputTokens;
      if (reported > 0) this.usedTokens = reported;
      this.onEvent({ type: "turn_end", usage: turn.usage, contextTokens: this.usedTokens });

      const text = textOf(turn.content);
      const toolUses = turn.content.filter((b): b is ToolUseBlock => b.type === "tool_use");

      if (turn.stopReason === "pause_turn") continue;
      if (turn.stopReason === "refusal") {
        const category = turn.refusalCategory ? ` (${turn.refusalCategory})` : "";
        this.onEvent({
          type: "notice",
          code: "refusal",
          detail: turn.refusalCategory ?? undefined,
          message: `The model declined this request${category}.`,
        });
        await this.closeUnrunToolCalls(toolUses, "Not run: the model's turn ended with a refusal.");
        return finish("refusal", text);
      }
      if (turn.stopReason === "model_context_window_exceeded") {
        await this.closeUnrunToolCalls(toolUses, "Not run: the conversation reached the context window limit.");
        if (overflowed || !(await this.compact(signal, usage, { midTask: true, tooLong: true }))) {
          return finish(signal?.aborted ? "aborted" : "context_window_exceeded", text);
        }
        overflowed = true;
        continue;
      }
      if (turn.stopReason === "max_tokens") {
        if (toolUses.length === 0) return finish("max_tokens", text);
        await this.closeUnrunToolCalls(toolUses, TRUNCATED_TOOL_CALL);
        continue;
      }
      if (toolUses.length === 0) {
        const next = signal?.aborted ? { blocks: [], label: "" } : await this.takeQueued();
        if (next.blocks.length === 0) return finish("end_turn", text);
        this.checkpoints.begin(next.label);
        await this.append({ role: "user", content: next.blocks });
        continue;
      }

      overflowed = false;
      const results = await this.runTools(toolUses, signal);
      const added = signal?.aborted ? [] : (await this.takeQueued()).blocks;
      await this.append({ role: "user", content: [...results, ...added] });
      if (signal?.aborted) return finish("aborted", text);
    }
    return finish("max_turns");
  }

  /** The conversation as a client shows it. Thinking and the environment block are left out. */
  items(): TranscriptItem[] {
    const items: TranscriptItem[] = [];
    const tools = new Map<string, ToolItem>();
    this.messages.forEach((message, index) => {
      if (this.summaries.has(index)) {
        items.push({ type: "compaction", summary: summaryOf(message) });
        return;
      }
      const blocks = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : (message.content ?? []);
      if (message.role === "user") {
        const texts: string[] = [];
        const attachments: MessageAttachment[] = [];
        const pictures: string[] = [];
        blocks.forEach((block, i) => {
          if (block.type === "image" && block.source.type === "base64") {
            pictures.push(`data:${block.source.media_type};base64,${block.source.data}`);
          }
          // run() puts the environment block first in the first message.
          if (block.type !== "text" || (index === 0 && i === 0 && blocks.length > 1)) return;
          if (isLeftOutDocument(block.text) || isPlanNote(block.text) || isCommandNote(block.text)) return;
          const attached = parseAttachmentNote(block.text);
          if (attached) attachments.push(...attached);
          else texts.push(block.text);
        });
        for (const item of attachments) if (item.kind === "image") item.dataUrl = pictures.shift();
        if (texts.length > 0 || attachments.length > 0) {
          // A message that also answers tool calls is in the middle of a turn: nothing can branch off there.
          const startsTurn = !blocks.some((block) => block.type === "tool_result");
          items.push({ type: "user", text: texts.join("\n\n"), ...(attachments.length > 0 ? { attachments } : {}), ...(startsTurn && { at: index }) });
        }
        for (const block of blocks) {
          if (block.type !== "tool_result") continue;
          const item = tools.get(block.tool_use_id);
          if (!item) continue;
          item.status = block.is_error ? "error" : "done";
          item.preview = preview(resultText(block.content));
        }
        return;
      }
      for (const block of blocks) {
        if (block.type === "text") {
          const last = items.at(-1);
          if (last?.type === "assistant") last.text += block.text;
          else items.push({ type: "assistant", text: block.text });
        } else if (block.type === "tool_use" && block.name === PRESENT_PLAN) {
          const plan = (block.input as { plan?: unknown } | null)?.plan;
          if (typeof plan === "string" && plan.trim() !== "") items.push({ type: "plan", text: plan });
        } else if (block.type === "tool_use" && block.name !== TODO_TOOL) {
          const item: ToolItem = {
            type: "tool",
            id: block.id,
            name: block.name,
            ...this.describe(block.name, block.input),
            status: "error",
            preview: "No result was recorded.",
          };
          tools.set(block.id, item);
          items.push(item);
        }
      }
    });
    return items;
  }

  private describe(toolName: string, input: unknown): { summary: string; target: string } {
    const tool = this.tools.get(toolName);
    const parsed = tool?.schema.safeParse(input);
    if (!tool || !parsed?.success) return { summary: toolName, target: "" };
    try {
      const { summary, target } = tool.access(parsed.data, this.toolContext(undefined));
      return { summary, target };
    } catch {
      return { summary: toolName, target: "" };
    }
  }

  private toolContext(signal: AbortSignal | undefined): ToolContext {
    const worktree = this.meta.worktree && worktreeLimits(this.meta.worktree);
    return {
      sessionId: this.id,
      workspace: this.workspace,
      checkpoints: this.checkpoints,
      readFiles: this.readFiles,
      todos: this.todos,
      skills: this.skills,
      signal,
      emit: this.onEvent,
      planning: this.permissions.mode === "plan",
      background: this.background,
      memory: this.options.memory,
      ...(this.sandbox && {
        sandbox: {
          runner: this.sandbox,
          limits: {
            writable: [this.workspace.root, ...(worktree?.writable ?? [])],
            // The data folder holds the conversations and keys, even when the workspace is a folder above it.
            protected: [...protectedPaths(this.workspace.root), ...(worktree?.protected ?? []), this.dataDir],
            unreadable: [...credentialPaths(), path.join(this.dataDir, "secrets.json")],
          },
        },
      }),
    };
  }

  /** Every tool_use needs a tool_result in the next message, or the history becomes invalid. */
  private async closeUnrunToolCalls(blocks: ToolUseBlock[], reason: string): Promise<void> {
    if (blocks.length === 0) return;
    await this.append({ role: "user", content: blocks.map((b) => errorResult(b.id, reason)) });
  }

  private async runTools(blocks: ToolUseBlock[], signal: AbortSignal | undefined): Promise<ToolResultBlock[]> {
    const ctx = this.toolContext(signal);
    const prepared: Prepared[] = [];
    for (const block of blocks) prepared.push(await this.prepare(block, ctx));

    // Reads cannot get in each other's way; nor can sub-agents, which are told to keep to their own files.
    const together = prepared.every((p) => p.kind === "run" && p.access.kind === "read");
    if (together) return Promise.all(prepared.map((p) => this.execute(p, ctx)));
    const results: ToolResultBlock[] = [];
    for (const p of prepared) results.push(await this.execute(p, ctx));
    return results;
  }

  private async prepare(block: ToolUseBlock, ctx: ToolContext): Promise<Prepared> {
    const tool = this.tools.get(block.name);
    if (!tool) return { kind: "refused", block, message: `There is no tool named ${block.name}.` };
    const parsed = tool.schema.safeParse(block.input);
    if (!parsed.success) {
      return {
        kind: "refused",
        block,
        message:
          `Invalid input for ${block.name}, so it was not run:\n${z.prettifyError(parsed.error)}\n` +
          JSON.stringify({ INVALID_JSON: JSON.stringify(block.input) }),
      };
    }
    const access = tool.access(parsed.data, ctx);
    const refusal = this.permissions.refusal(access) ?? (await this.ownDataRefusal(access));
    if (refusal) return { kind: "refused", block, message: refusal };
    const held = hookable(block.name, access) ? await this.options.hooks?.beforeTool(callOf(block.name, parsed.data, access), ctx.signal) : null;
    if (held) return { kind: "refused", block, message: held };
    if (access.kind === "plan") this.onEvent({ type: "plan", text: access.target });
    if (await this.permissions.needsApproval(access, this.workspace)) {
      const approver = this.options.approver;
      if (!approver) {
        return {
          kind: "refused",
          block,
          message: `Not allowed without approval in permission mode "${this.permissions.mode}": ${access.summary}`,
        };
      }
      const decision = ctx.signal?.aborted
        ? "deny"
        : await approver({
            toolName: tool.name,
            kind: access.kind,
            summary: access.summary,
            target: access.target,
            ...(access.outsideSandbox && { outsideSandbox: true }),
            canAllowAlways: this.permissions.canRemember(access),
          });
      if (decision === "deny") {
        const message =
          access.kind === "plan"
            ? "The user did not approve this plan. Plan mode is still on: change the plan as they ask, or ask them what they want changed, and present it again."
            : `The user did not allow: ${access.summary}`;
        return { kind: "refused", block, message };
      }
      if (access.kind === "plan") {
        this.toldPlanning = false;
        this.onEvent({ type: "permission_mode", mode: this.permissions.leavePlan() });
      } else if (decision === "allow-always") this.permissions.rememberAllow(access);
    }
    return { kind: "run", block, tool, input: parsed.data, access };
  }

  /**
   * Why a file call may not touch NeoBot's own data folder, or null. What is kept there decides
   * what later tasks may do and are told: the hooks, the rules, the notes, the connectors, the
   * conversations. A workspace above it (the home folder) does not make it the agent's to
   * change. Skills are the exception, as files the user may well ask to have improved.
   */
  private async ownDataRefusal(access: ToolAccess): Promise<string | null> {
    if (access.kind !== "edit" && access.kind !== "read") return null;
    for (const target of access.paths) {
      if (!(await this.ownData.contains(target).catch(() => false))) continue;
      if (access.kind === "edit" && !(await this.ownSkills.contains(target).catch(() => false))) {
        return `Not run: ${this.workspace.display(target)} is in NeoBot's own data folder, which tasks do not change. The user changes what is kept there in Settings and Customize.`;
      }
      if (access.kind === "read" && (await this.ownSecrets.contains(target).catch(() => false))) return "Not run: that file holds the user's saved keys.";
    }
    return null;
  }

  private async execute(prepared: Prepared, ctx: ToolContext): Promise<ToolResultBlock> {
    const { block } = prepared;
    if (prepared.kind === "refused") {
      this.onEvent({ type: "tool_end", id: block.id, name: block.name, isError: true, preview: prepared.message });
      return errorResult(block.id, prepared.message);
    }
    if (ctx.signal?.aborted) return errorResult(block.id, "Interrupted by the user before this ran.");

    this.onEvent({
      type: "tool_start",
      id: block.id,
      name: block.name,
      summary: prepared.access.summary,
      target: prepared.access.target,
    });
    try {
      const result = await prepared.tool.run(prepared.input, {
        ...ctx,
        callId: block.id,
        ...(!this.lead && { delegate: (task) => this.delegate(task, block.id, ctx.signal) }),
      });
      const images = typeof result === "string" ? [] : result.images;
      let output = await this.limitOutput(block.id, typeof result === "string" ? result : result.text);
      const reported = hookable(block.name, prepared.access)
        ? await this.options.hooks?.afterTool({ ...callOf(block.name, prepared.input, prepared.access), output }, ctx.signal)
        : null;
      if (reported) output = `${output}\n\n${reported}`;
      this.onEvent({ type: "tool_end", id: block.id, name: block.name, isError: false, preview: preview(output) });
      if (images.length === 0) return { type: "tool_result", tool_use_id: block.id, content: output };
      return {
        type: "tool_result",
        tool_use_id: block.id,
        content: [
          { type: "text", text: output },
          ...images.map((image) => ({
            type: "image" as const,
            source: { type: "base64" as const, media_type: image.mediaType, data: image.data },
          })),
        ],
      };
    } catch (err) {
      const message = err instanceof ToolError ? err.message : `${block.name} failed: ${(err as Error).message}`;
      this.onEvent({ type: "tool_end", id: block.id, name: block.name, isError: true, preview: preview(message) });
      return errorResult(block.id, message);
    }
  }

  /**
   * Runs a task in a sub-agent: a session of its own in this one's folder, with a fresh context,
   * this session's rules and workspace, and no way to start sub-agents itself. Returns its
   * report. What it does shows here only as progress on the call that started it.
   */
  private async delegate(task: { description: string; prompt: string }, callId: string, signal: AbortSignal | undefined): Promise<string> {
    if (this.subAgents >= MAX_SUBAGENTS) await new Promise<void>((resolve) => this.subAgentQueue.push(resolve));
    else this.subAgents++;
    try {
      if (signal?.aborted) return "Interrupted by the user before the sub-agent started.";
      const dir = path.join(this.sessionDir, "agents", callId.replace(/[^\w-]/g, "_"));
      const now = new Date().toISOString();
      const child = new AgentSession(
        {
          ...this.options,
          model: this.client,
          tools: [...this.tools.values()].filter((tool) => forSubAgents(tool.name)),
          maxTurns: MAX_SUBAGENT_TURNS,
          sandbox: this.sandbox,
          contextWindow: this.windowOverride,
          resumeSessionId: undefined,
          onEvent: (event) => {
            if (event.type === "tool_start") this.onEvent({ type: "tool_progress", id: callId, text: event.summary });
            else if (event.type === "notice") this.onEvent(event);
          },
        },
        { ...this.meta, id: randomUUID(), title: task.description, createdAt: now, updatedAt: now, archived: false },
        dir,
        new Transcript(dir),
        [],
        [],
        this.skills,
        { permissions: this.permissions, checkpoints: this.checkpoints, background: this.background, workspace: this.workspace },
      );
      const result = await child.send(task.prompt, signal).finally(() => {
        // Whatever the sub-agent used is the lead's to account for, also when it failed.
        addUsage(this.spent.usage, child.spent.usage);
        this.spent.usd += child.spent.usd;
        this.spent.partial ||= child.spent.partial;
      });
      // Cut short, it has no last word; what it last said is the nearest thing to a report.
      const said = [...child.history].reverse().find((m) => m.role === "assistant" && textOf(contentOf(m)) !== "");
      const report = result.finalText || (said ? textOf(contentOf(said)) : "") || "(The sub-agent wrote no report.)";
      if (result.stopReason === "end_turn") return report;
      const why = result.stopReason === "aborted" ? "it was interrupted by the user" : `it stopped early (${result.stopReason})`;
      return `${report}\n\n[The sub-agent did not finish: ${why}. Its ${result.turns} turns are saved in ${dir}.]`;
    } finally {
      const next = this.subAgentQueue.shift();
      if (next) next();
      else this.subAgents--;
    }
  }

  /** Long output is cut to its head and tail; the full text stays readable in the session folder. */
  private async limitOutput(toolUseId: string, output: string): Promise<string> {
    if (output.length <= MAX_TOOL_OUTPUT_CHARS) return output;
    const file = path.join(this.sessionDir, "tool-outputs", `${toolUseId}.txt`);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, output);
    const omitted = output.length - KEPT_HEAD_CHARS - KEPT_TAIL_CHARS;
    return (
      `${output.slice(0, KEPT_HEAD_CHARS)}\n\n[… ${omitted} characters omitted. Full output: ${file} ` +
      `(use read_file with offset/limit, or grep it)]\n\n${output.slice(-KEPT_TAIL_CHARS)}`
    );
  }

  private async append(message: Message): Promise<void> {
    this.messages.push(message);
    this.usedTokens += estimateTokens([message]);
    await this.transcript.append(message);
  }

  /** A summary alone is never summarized again, however small the window. */
  /** Adds a turn to what the session has used, priced as the model it ran on. */
  private record(usage: Usage): void {
    addUsage(this.spent.usage, usage);
    const price = this.client.price;
    const tokens = usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
    if (!price) this.spent.partial ||= tokens > 0;
    else {
      this.spent.usd +=
        (usage.inputTokens * price.input + usage.outputTokens * price.output + usage.cacheReadTokens * price.cacheRead + usage.cacheWriteTokens * price.cacheWrite) /
        1_000_000;
    }
  }

  private nearLimit(): boolean {
    return this.usedTokens >= this.contextWindow * COMPACT_AT && this.messages.length - this.contextStart >= 2;
  }

  /**
   * Has the model summarize what it is sent, then sends it the summary instead. The messages
   * stay in the session and on disk; only where the model's context starts moves. With
   * `tooLong`, the conversation no longer fits a request, so the summary is made from a
   * shortened plain-text copy. False when no summary could be made, and nothing changed.
   */
  private async compact(
    signal: AbortSignal | undefined,
    usage: Usage,
    how: { midTask: boolean; tooLong?: boolean },
  ): Promise<boolean> {
    const context = this.context();
    if (context.length < 2) return false;
    this.onEvent({ type: "compaction_start" });
    let summary: string | null = null;
    let failure: string | undefined;
    try {
      summary = await this.summarize(context, signal, usage, how.tooLong ?? false);
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err);
    }
    if (summary === null || signal?.aborted) {
      this.onEvent({ type: "compaction_end", summary: null, contextTokens: this.usedTokens });
      if (!signal?.aborted) {
        this.onEvent({
          type: "notice",
          code: "compaction_failed",
          detail: failure,
          message: "The conversation could not be summarized, so it continues at its full length.",
        });
      }
      return false;
    }
    const message = summaryMessage({
      environment: await this.environment(),
      summary,
      transcriptFile: this.transcript.file,
      checklist: this.todos,
      midTask: how.midTask,
    });
    // What the summary replaces includes the message that said plan mode is on.
    if (this.toldPlanning && Array.isArray(message.content)) message.content.push({ type: "text", text: PLAN_MODE_ON });
    this.contextStart = this.messages.length;
    this.summaries.add(this.contextStart);
    this.messages.push(message);
    await this.transcript.appendSummary(message);
    // The model no longer has what it read, so it has to read a file again before changing it.
    this.readFiles.clear();
    this.usedTokens = this.fixedTokens + estimateTokens([message]);
    this.onEvent({ type: "compaction_end", summary, contextTokens: this.usedTokens });
    return true;
  }

  private async summarize(context: Message[], signal: AbortSignal | undefined, usage: Usage, tooLong: boolean): Promise<string | null> {
    const ask = async (messages: Message[], tools: ToolSpec[]) => {
      const turn = await this.client.turn({
        system: this.systemPrompt,
        tools,
        messages,
        cacheKey: this.id,
        signal,
        // The summary is not part of the conversation the user reads.
        onEvent: (event) => {
          if (event.type === "notice") this.onEvent(event);
        },
      });
      addUsage(usage, turn.usage);
      this.record(turn.usage);
      return summaryFrom(textOf(turn.content));
    };
    if (!tooLong) {
      try {
        const summary = await ask(withSummaryPrompt(context), this.toolSpecs);
        if (summary) return summary;
      } catch (err) {
        if (signal?.aborted || !isRejectedRequest(err)) throw err;
      }
    }
    // About half the window at three characters a token; halved again while the provider still refuses it.
    let maxChars = this.contextWindow * 1.5;
    for (let attempt = 0; attempt < 3; attempt++, maxChars /= 2) {
      try {
        const transcript = renderTranscript(context, maxChars);
        return await ask([{ role: "user", content: `<transcript>\n${transcript}\n</transcript>\n\n${SUMMARY_PROMPT}` }], []);
      } catch (err) {
        if (signal?.aborted || !isRejectedRequest(err)) throw err;
      }
    }
    return null;
  }
}

function toToolSpec(tool: Tool): ToolSpec {
  if (tool.inputSchema) return { name: tool.name, description: tool.description, inputSchema: tool.inputSchema };
  const { $schema: _ignored, ...inputSchema } = z.toJSONSchema(tool.schema) as Record<string, unknown>;
  return { name: tool.name, description: tool.description, inputSchema };
}

function errorResult(toolUseId: string, message: string): ToolResultBlock {
  return { type: "tool_result", tool_use_id: toolUseId, content: message, is_error: true };
}

/** The input of the last checklist update that succeeded, so a resumed session shows its checklist. */
function lastChecklist(messages: readonly Message[]): TodoItem[] {
  const failed = new Set<string>();
  for (const message of messages) {
    if (message.role !== "user" || typeof message.content === "string") continue;
    for (const block of message.content ?? []) {
      if (block.type === "tool_result" && block.is_error) failed.add(block.tool_use_id);
    }
  }
  for (const message of [...messages].reverse()) {
    if (message.role !== "assistant" || typeof message.content === "string") continue;
    for (const block of [...(message.content ?? [])].reverse()) {
      if (block.type !== "tool_use" || block.name !== TODO_TOOL || failed.has(block.id)) continue;
      const todos = (block.input as { todos?: unknown }).todos;
      if (!Array.isArray(todos)) continue;
      return todos.filter(
        (t): t is TodoItem =>
          typeof t?.content === "string" && ["pending", "in_progress", "completed"].includes(t?.status),
      );
    }
  }
  return [];
}

/** Whether the last thing the saved conversation told the model about plan mode is that it is on. */
function lastToldPlanning(messages: readonly Message[]): boolean {
  for (const message of [...messages].reverse()) {
    if (message.role !== "user" || typeof message.content === "string") continue;
    for (const block of [...(message.content ?? [])].reverse()) {
      if (block.type === "text" && isPlanNote(block.text)) return saysPlanModeOn(block.text);
      if (block.type === "tool_result" && typeof block.content === "string" && block.content.startsWith(PLAN_APPROVED)) return false;
    }
  }
  return false;
}

/** Hooks are for what the agent does, not for its own checklist or the plan it shows. */
function hookable(toolName: string, access: ToolAccess): boolean {
  return toolName !== TODO_TOOL && access.kind !== "plan";
}

function callOf(tool: string, input: unknown, access: ToolAccess): ToolCall {
  const file = (access.kind === "read" || access.kind === "edit") && access.paths.length === 1 ? access.paths[0] : undefined;
  return { tool, input, ...(file !== undefined && { file }) };
}

function unansweredToolCalls(messages: readonly Message[]): Anthropic.Beta.BetaToolUseBlockParam[] {
  const last = messages.at(-1);
  if (last?.role !== "assistant" || typeof last.content === "string") return [];
  return last.content.filter((b) => b.type === "tool_use");
}

function firstPrompt(messages: readonly Message[]): string {
  const content = messages[0]?.content;
  if (typeof content === "string") return content;
  const texts = (content ?? []).flatMap((b) =>
    b.type === "text" && parseAttachmentNote(b.text) === null && !isLeftOutDocument(b.text) ? [b.text] : [],
  );
  return texts.filter((text) => !text.startsWith("<environment>")).at(-1) ?? "";
}

function resultText(content: ToolResultBlock["content"]): string {
  if (typeof content === "string") return content;
  return (content ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n");
}

function contentOf(message: Message): Anthropic.Beta.BetaContentBlockParam[] {
  return typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
}

function textOf(content: readonly (Anthropic.Beta.BetaContentBlock | Anthropic.Beta.BetaContentBlockParam)[]): string {
  return content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
}

function preview(output: string): string {
  const lines = output.split("\n").slice(0, 3).join("\n");
  return lines.length > 300 ? `${lines.slice(0, 300)}…` : lines;
}

function addUsage(total: Usage, turn: Usage): void {
  total.inputTokens += turn.inputTokens;
  total.outputTokens += turn.outputTokens;
  total.cacheReadTokens += turn.cacheReadTokens;
  total.cacheWriteTokens += turn.cacheWriteTokens;
}
