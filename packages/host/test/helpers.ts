import { mkdtemp, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { HostEvent } from "@neobot/protocol";
import type { ContentBlock, ModelClient, ModelTurn, ModelTurnRequest } from "../src";
import { CheckpointStore } from "../src/checkpoints";
import type { ToolContext } from "../src/tools/types";
import { Workspace } from "../src/workspace";

export async function tempDir(prefix = "neobot-test-"): Promise<string> {
  return realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
}

export function toolContext(root: string, extraReadRoots: string[] = []): ToolContext {
  return {
    sessionId: "test-session",
    workspace: new Workspace(root, extraReadRoots),
    checkpoints: new CheckpointStore(),
    readFiles: new Map(),
    todos: [],
  };
}

export function text(value: string): ContentBlock {
  return { type: "text", text: value, citations: null } as ContentBlock;
}

export function toolUse(id: string, name: string, input: unknown): ContentBlock {
  return { type: "tool_use", id, name, input } as ContentBlock;
}

const NO_USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

export function turn(content: ContentBlock[], stopReason: ModelTurn["stopReason"] = "end_turn"): ModelTurn {
  return { content, stopReason, usage: NO_USAGE };
}

/** Replies with the scripted turns in order and records every request it was sent. */
export class ScriptedModel implements ModelClient {
  readonly provider = "anthropic";
  readonly name = "scripted";
  readonly requests: ModelTurnRequest[] = [];

  constructor(private readonly turns: ModelTurn[]) {}

  async turn(request: ModelTurnRequest): Promise<ModelTurn> {
    this.requests.push({ ...request, messages: structuredClone(request.messages) });
    const next = this.turns.shift();
    if (!next) throw new Error("ScriptedModel ran out of turns");
    return next;
  }
}

/** Records host events and lets a test wait for the next one of a type. */
export class EventLog {
  readonly events: HostEvent[] = [];
  private waiters: { test: (e: HostEvent) => boolean; resolve: (e: HostEvent) => void }[] = [];

  readonly emit = (event: HostEvent): void => {
    this.events.push(event);
    for (const w of this.waiters.filter((w) => w.test(event))) w.resolve(event);
    this.waiters = this.waiters.filter((w) => !w.test(event));
  };

  next<T extends HostEvent["type"]>(type: T): Promise<Extract<HostEvent, { type: T }>> {
    return new Promise((resolve) => {
      this.waiters.push({ test: (e) => e.type === type, resolve: resolve as (e: HostEvent) => void });
    });
  }
}
