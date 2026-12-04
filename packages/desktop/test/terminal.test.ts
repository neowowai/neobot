import { mkdtemp, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loginShell, TerminalManager, type TerminalOwner } from "../src/main/terminal";

class FakeWindow implements TerminalOwner {
  readonly messages: unknown[][] = [];
  private destroyed = false;
  private readonly onDestroyed: (() => void)[] = [];

  send(channel: string, ...args: unknown[]): void {
    this.messages.push([channel, ...args]);
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  once(_event: "destroyed", listener: () => void): void {
    this.onDestroyed.push(listener);
  }
  destroy(): void {
    this.destroyed = true;
    for (const listener of this.onDestroyed) listener();
  }
  output(id: string): string {
    return this.messages.filter(([channel, from]) => channel === "data" && from === id).map(([, , data]) => data).join("");
  }
}

async function until(test: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!test()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("TerminalManager", () => {
  it("runs a shell in the folder, takes input only from its window, and reports how it exited", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-terminal-")));
    const terminals = new TerminalManager({ data: "data", exit: "exit" }, { file: "/bin/sh", args: [] });
    const owner = new FakeWindow();
    const other = new FakeWindow();
    const id = await terminals.open(owner, dir, 100, 30);

    terminals.write(other, id, "echo other-$((1+1))\n");
    terminals.write(owner, id, "pwd; echo size=$(stty size); echo owner-$((20+22))\n");
    await until(() => owner.output(id).includes("owner-42"));
    expect(owner.output(id)).toContain(dir);
    expect(owner.output(id)).toContain("size=30 100");
    expect(owner.output(id)).not.toContain("other-2");
    expect(other.messages).toEqual([]);

    terminals.write(owner, id, "exit 3\n");
    await until(() => owner.messages.some(([channel]) => channel === "exit"));
    expect(owner.messages.find(([channel]) => channel === "exit")).toEqual(["exit", id, 3]);
  });

  it("stops a window's shells when the window closes", async () => {
    const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "neobot-terminal-")));
    const terminals = new TerminalManager({ data: "data", exit: "exit" }, { file: "/bin/sh", args: [] });
    const owner = new FakeWindow();
    const id = await terminals.open(owner, dir, 80, 24);
    terminals.write(owner, id, "echo ready\n");
    await until(() => owner.output(id).includes("ready"));
    owner.destroy();
    const before = owner.messages.length;
    terminals.write(owner, id, "echo after\n");
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(owner.messages.length).toBe(before);
  });
});

describe("the terminal's shell", () => {
  it("is the user's own as a login shell, and PowerShell on Windows", () => {
    expect(loginShell("darwin", { SHELL: "/opt/homebrew/bin/fish" })).toEqual({ file: "/opt/homebrew/bin/fish", args: ["-l"] });
    expect(loginShell("darwin", {})).toEqual({ file: "/bin/zsh", args: ["-l"] });
    expect(loginShell("linux", {})).toEqual({ file: "/bin/bash", args: ["-l"] });
    expect(loginShell("win32", { SystemRoot: "D:\\Windows", SHELL: "/usr/bin/bash" })).toEqual({
      file: "D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      args: ["-NoLogo"],
    });
  });
});
