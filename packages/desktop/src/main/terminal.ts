import { randomUUID } from "node:crypto";
import path from "node:path";
import type { IPty } from "node-pty";

/** The window a terminal belongs to; only it may type into or resize that terminal. */
export interface TerminalOwner {
  send(channel: string, ...args: unknown[]): void;
  isDestroyed(): boolean;
  once(event: "destroyed", listener: () => void): unknown;
}

interface Live {
  pty: IPty;
  owner: TerminalOwner;
  pending: string;
  timer: ReturnType<typeof setTimeout> | null;
}

/** Output is sent at most this often, so a command that floods the terminal does not flood IPC. */
const FLUSH_MS = 8;
const MAX_SIZE = 1000;

export interface ShellCommand {
  file: string;
  args: string[];
}

/**
 * The user's shell: on macOS and Linux a login shell, so it reads their profile the way a
 * terminal app does; on Windows, PowerShell, which every Windows 10 and 11 has.
 */
export function loginShell(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): ShellCommand {
  if (platform === "win32") {
    return { file: path.win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"), args: ["-NoLogo"] };
  }
  return { file: env.SHELL || (platform === "darwin" ? "/bin/zsh" : "/bin/bash"), args: ["-l"] };
}

/**
 * node-pty 1.1.0 brings its compiled part for macOS and Windows only: on Linux there is one
 * only when it was compiled there. It is loaded when a terminal is first opened, so a copy of
 * the app without it still starts, and says why its terminal does not.
 */
async function ptySpawn(): Promise<typeof import("node-pty").spawn> {
  try {
    return (await import("node-pty")).spawn;
  } catch (err) {
    throw new Error(`This copy of NeoBot was built without its terminal (${(err as Error).message.split("\n")[0]}).`);
  }
}

/** Shells in pseudo-terminals for the window's terminal panel. */
export class TerminalManager {
  private readonly live = new Map<string, Live>();
  private readonly owners = new WeakSet<TerminalOwner>();

  constructor(
    private readonly channels: { data: string; exit: string },
    private readonly shell: ShellCommand = loginShell(),
  ) {}

  /** Starts a shell in `cwd` and returns its id; output and exit arrive on the owner's channels. */
  async open(owner: TerminalOwner, cwd: string, cols: number, rows: number): Promise<string> {
    const spawn = await ptySpawn();
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) {
      if (value !== undefined && !name.startsWith("ELECTRON_")) env[name] = value;
    }
    // Apps started from the Finder get no LANG, and shells then treat non-ASCII output as bytes.
    env.LANG ??= "en_US.UTF-8";
    const pty = spawn(this.shell.file, this.shell.args, {
      name: "xterm-256color",
      cols: size(cols, 80),
      rows: size(rows, 24),
      cwd,
      env: { ...env, TERM: "xterm-256color", COLORTERM: "truecolor", TERM_PROGRAM: "NeoBot" },
    });
    const id = randomUUID();
    const live: Live = { pty, owner, pending: "", timer: null };
    this.live.set(id, live);
    pty.onData((data) => {
      live.pending += data;
      live.timer ??= setTimeout(() => this.flush(id, live), FLUSH_MS);
    });
    pty.onExit(({ exitCode }) => {
      this.flush(id, live);
      this.live.delete(id);
      if (!owner.isDestroyed()) owner.send(this.channels.exit, id, exitCode);
    });
    if (!this.owners.has(owner)) {
      this.owners.add(owner);
      owner.once("destroyed", () => {
        for (const [other, entry] of this.live) if (entry.owner === owner) this.kill(owner, other);
      });
    }
    return id;
  }

  write(owner: TerminalOwner, id: string, data: string): void {
    this.owned(owner, id)?.pty.write(data);
  }

  resize(owner: TerminalOwner, id: string, cols: number, rows: number): void {
    this.owned(owner, id)?.pty.resize(size(cols, 80), size(rows, 24));
  }

  kill(owner: TerminalOwner, id: string): void {
    const live = this.owned(owner, id);
    if (!live) return;
    this.live.delete(id);
    if (live.timer) clearTimeout(live.timer);
    live.pty.kill();
  }

  killAll(): void {
    for (const [id, live] of this.live) this.kill(live.owner, id);
  }

  private owned(owner: TerminalOwner, id: string): Live | undefined {
    const live = this.live.get(id);
    return live?.owner === owner ? live : undefined;
  }

  private flush(id: string, live: Live): void {
    if (live.timer) clearTimeout(live.timer);
    live.timer = null;
    if (live.pending === "" || live.owner.isDestroyed()) return;
    live.owner.send(this.channels.data, id, live.pending);
    live.pending = "";
  }
}

function size(value: number, fallback: number): number {
  return Number.isInteger(value) && value > 0 ? Math.min(value, MAX_SIZE) : fallback;
}
