import { FitAddon } from "@xterm/addon-fit";
import { type ITheme, Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { neobot } from "./neobot";

/** ANSI colours readable on each background; xterm's defaults assume a dark one. */
const THEMES: Record<"light" | "dark", ITheme> = {
  light: {
    background: "#ffffff",
    foreground: "#141a22",
    cursor: "#8a6514",
    cursorAccent: "#ffffff",
    selectionBackground: "#ad872940",
    black: "#000000",
    red: "#cd3131",
    green: "#107c10",
    yellow: "#946b00",
    blue: "#0451a5",
    magenta: "#bc05bc",
    cyan: "#0598bc",
    white: "#555555",
    brightBlack: "#666666",
    brightRed: "#cd3131",
    brightGreen: "#14ce14",
    brightYellow: "#b5ba00",
    brightBlue: "#0451a5",
    brightMagenta: "#bc05bc",
    brightCyan: "#0598bc",
    brightWhite: "#a5a5a5",
  },
  dark: {
    background: "#1e242d",
    foreground: "#eef1f6",
    cursor: "#ddbb68",
    cursorAccent: "#1e242d",
    selectionBackground: "#d4b05a4d",
    black: "#000000",
    red: "#f14c4c",
    green: "#23d18b",
    yellow: "#e5e510",
    blue: "#3b8eea",
    magenta: "#d670d6",
    cyan: "#29b8db",
    white: "#e5e5e5",
    brightBlack: "#7a8291",
    brightRed: "#f14c4c",
    brightGreen: "#23d18b",
    brightYellow: "#f5f543",
    brightBlue: "#3b8eea",
    brightMagenta: "#d670d6",
    brightCyan: "#29b8db",
    brightWhite: "#ffffff",
  },
};

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
const currentTheme = () => THEMES[darkQuery.matches ? "dark" : "light"];

export type TerminalStatus = "idle" | "starting" | "running" | "exited";

export interface TerminalMessages {
  exited(code: number): string;
  failed(detail: string): string;
}

/**
 * A project folder's terminal: an xterm in an element of its own, moved into whichever panel
 * shows it, and the shell behind it. It lives until the window closes.
 */
export class TerminalSession {
  readonly element = document.createElement("div");
  status: TerminalStatus = "idle";
  private readonly term: Terminal;
  private readonly fit = new FitAddon();
  private ptyId: string | null = null;
  /** What was typed while the shell was starting; sent once it runs. */
  private typedEarly = "";
  private opened = false;
  private readonly listeners = new Set<() => void>();

  constructor(
    readonly workspace: string,
    private readonly messages: TerminalMessages,
  ) {
    this.element.className = "terminal-screen";
    this.term = new Terminal({
      fontFamily: '"SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: 12.5,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 5000,
      macOptionIsMeta: false,
      theme: currentTheme(),
    });
    this.term.loadAddon(this.fit);
    this.term.attachCustomKeyEventHandler((e) => {
      if (e.type !== "keydown") return true;
      if (e.metaKey && e.key === "k") {
        this.term.clear();
        return false;
      }
      // Ctrl+` toggles the panel; the window handles it.
      return !(e.ctrlKey && e.key === "`");
    });
    this.term.onData((data) => {
      if (this.status === "running" && this.ptyId) neobot.terminalWrite(this.ptyId, data);
      else if (this.status === "starting") this.typedEarly += data;
      else if (this.status === "exited" && data === "\r") this.restart();
    });
    this.term.onResize(({ cols, rows }) => {
      if (this.ptyId) neobot.terminalResize(this.ptyId, cols, rows);
    });
    darkQuery.addEventListener("change", () => {
      this.term.options.theme = currentTheme();
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called when the panel shows this terminal: lays it out, starts the shell the first time, and focuses it. */
  show(): void {
    if (!this.element.isConnected || this.element.clientWidth === 0) return;
    if (!this.opened) {
      this.term.open(this.element);
      this.opened = true;
    }
    this.layout();
    if (this.status === "idle") this.start();
    this.term.focus();
  }

  layout(): void {
    if (this.opened && this.element.clientWidth > 0 && this.element.clientHeight > 0) this.fit.fit();
  }

  clear(): void {
    this.term.clear();
    this.term.focus();
  }

  restart(): void {
    this.stop();
    this.term.reset();
    this.start();
    this.term.focus();
  }

  write(data: string): void {
    this.term.write(data);
  }

  exited(code: number): void {
    byId.delete(this.ptyId ?? "");
    this.ptyId = null;
    this.setStatus("exited");
    this.term.write(`\r\n\x1b[2m${this.messages.exited(code)}\x1b[0m\r\n`);
  }

  private start(): void {
    this.setStatus("starting");
    neobot.terminalOpen(this.workspace, this.term.cols, this.term.rows).then(
      (id) => {
        this.ptyId = id;
        byId.set(id, this);
        this.setStatus("running");
        if (this.typedEarly) neobot.terminalWrite(id, this.typedEarly);
        this.typedEarly = "";
      },
      (err: unknown) => {
        this.typedEarly = "";
        this.setStatus("exited");
        const detail = err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err);
        this.term.write(`\x1b[31m${this.messages.failed(detail)}\x1b[0m\r\n`);
      },
    );
  }

  private stop(): void {
    if (!this.ptyId) return;
    byId.delete(this.ptyId);
    neobot.terminalKill(this.ptyId);
    this.ptyId = null;
  }

  private setStatus(status: TerminalStatus): void {
    this.status = status;
    for (const listener of this.listeners) listener();
  }
}

const sessions = new Map<string, TerminalSession>();
const byId = new Map<string, TerminalSession>();
let listening = false;

/** The terminal for a project folder, made the first time it is asked for. */
export function terminalFor(workspace: string, messages: TerminalMessages): TerminalSession {
  if (!listening) {
    listening = true;
    neobot.onTerminalData((id, data) => byId.get(id)?.write(data));
    neobot.onTerminalExit((id, code) => byId.get(id)?.exited(code));
  }
  let session = sessions.get(workspace);
  if (!session) {
    session = new TerminalSession(workspace, messages);
    sessions.set(workspace, session);
  }
  return session;
}
