import type { AgentEvent, TodoItem, ToolKind } from "@neobot/protocol";
import type { z } from "zod";
import type { BackgroundJobs } from "../background";
import type { CheckpointStore } from "../checkpoints";
import type { Skill } from "../extensions/skills";
import type { SessionMemory } from "../memory";
import type { CommandSandbox, SandboxLimits } from "../sandbox";
import type { Workspace } from "../workspace";

export type { TodoItem };

export interface ToolContext {
  /** The session the call belongs to, for tools that keep state per session outside it. */
  sessionId: string;
  workspace: Workspace;
  checkpoints: CheckpointStore;
  /** mtime of each file when the agent last read or wrote it. */
  readFiles: Map<string, number>;
  todos: TodoItem[];
  /** Skills the session can load. */
  skills?: readonly Skill[];
  signal?: AbortSignal;
  /** Lets a tool report progress of its own, such as an updated checklist. */
  emit?: (event: AgentEvent) => void;
  /** The id of the call being run, for progress reported against it. */
  callId?: string;
  /** Runs a task in a sub-agent and returns its report; absent where sub-agents cannot be started. */
  delegate?: (task: { description: string; prompt: string }) => Promise<string>;
  /** Whether the session is in plan mode, where only a plan may come of the work. */
  planning?: boolean;
  /** The session's commands that keep running after the call that started them. */
  background?: BackgroundJobs;
  /** Where notes for later tasks are kept; absent where there is nowhere to keep them. */
  memory?: SessionMemory;
  /** What holds commands in, and to what; absent when commands run as the user. */
  sandbox?: { runner: CommandSandbox; limits: SandboxLimits };
}

/** What a call touches, computed before it runs so the permission policy can decide. */
export interface ToolAccess {
  kind: ToolKind;
  /** Absolute paths the call reads or writes; empty for commands. */
  paths: string[];
  summary: string;
  /** What the call acts on, without a verb: a workspace-relative path, a command, a pattern. */
  target: string;
  /** For commands, connector tools, sites and apps: what an "allow always" answer remembers. */
  ruleKey?: string;
  /** For commands, connector tools and browser pages: known harmless, so it can run without asking. */
  readOnly?: boolean;
  /** A command the sandbox holds: whatever it does, it changes files only in the workspace. */
  sandboxed?: boolean;
  /** A command asked to run outside a sandbox that would otherwise hold it. */
  outsideSandbox?: boolean;
}

export interface ToolImage {
  mediaType: "image/png" | "image/jpeg";
  /** Base64. */
  data: string;
}

/** A result with pictures, such as a screenshot. They follow the text in the tool result. */
export interface ToolOutput {
  text: string;
  images: ToolImage[];
}

export interface Tool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  /** Sent to the model in place of the JSON Schema derived from `schema`, for tools defined elsewhere. */
  inputSchema?: Record<string, unknown>;
  access(input: z.infer<S>, ctx: ToolContext): ToolAccess;
  run(input: z.infer<S>, ctx: ToolContext): Promise<string | ToolOutput>;
}

/** A failure the model should see and recover from, as opposed to a bug. */
export class ToolError extends Error {}

export function defineTool<S extends z.ZodType>(tool: Tool<S>): Tool {
  return tool as unknown as Tool;
}
