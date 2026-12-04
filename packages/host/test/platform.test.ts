import type { spawn } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { shellNote } from "../src/prompt";
import { bubblewrapArgs, type CommandSandbox, credentialPaths, holdsUp, systemSandbox } from "../src/sandbox";
import { findShell, killTree, treeOptions } from "../src/shell";

describe("the shell commands run with", () => {
  it("is bash where there is one, and sh where there is not", () => {
    const bash = findShell("linux", {}, (file) => file === "/bin/bash");
    expect([bash.name, bash.file, bash.args("ls -la")]).toEqual(["bash", "/bin/bash", ["-c", "ls -la"]]);
    expect(findShell("darwin", {}, () => true).file).toBe("/bin/bash");
    const sh = findShell("linux", {}, () => false);
    expect([sh.name, sh.file, sh.args("ls")]).toEqual(["sh", "/bin/sh", ["-c", "ls"]]);
  });

  it("is Git's bash on Windows, never WSL's, and PowerShell without it", () => {
    const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local", SystemRoot: "C:\\Windows" };
    const installed = (...files: string[]) => (file: string) => files.includes(file);
    const wsl = "C:\\Windows\\System32\\bash.exe";

    expect(findShell("win32", env, installed("C:\\Program Files\\Git\\bin\\bash.exe", wsl))).toMatchObject({ name: "bash", file: "C:\\Program Files\\Git\\bin\\bash.exe" });
    expect(findShell("win32", env, installed("C:\\Users\\ada\\AppData\\Local\\Programs\\Git\\bin\\bash.exe")).file).toBe("C:\\Users\\ada\\AppData\\Local\\Programs\\Git\\bin\\bash.exe");
    expect(findShell("win32", { ...env, NEOBOT_BASH: "D:\\tools\\bash.exe" }, installed("D:\\tools\\bash.exe", "C:\\Program Files\\Git\\bin\\bash.exe")).file).toBe("D:\\tools\\bash.exe");

    const powershell = findShell("win32", env, installed(wsl));
    expect(powershell.name).toBe("PowerShell");
    expect(powershell.file).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
    expect(powershell.args("Get-ChildItem")).toEqual(["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "Get-ChildItem"]);
    expect(findShell("win32", {}, () => false).file).toBe("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
  });

  it("is named to the model only when it is not bash", () => {
    expect(shellNote("bash")).toEqual([]);
    expect(shellNote("PowerShell")).toEqual([expect.stringMatching(/^Shell: Windows PowerShell 5\.1\..*write PowerShell\.$/)]);
    expect(shellNote("sh")).toEqual([expect.stringMatching(/^Shell: sh\..*keep to POSIX sh\.$/)]);
  });

  it("is started and ended as a whole: a process group where there are groups, taskkill on Windows", () => {
    expect(treeOptions("darwin")).toEqual({ detached: true, windowsHide: true });
    expect(treeOptions("linux")).toEqual({ detached: true, windowsHide: true });
    expect(treeOptions("win32")).toEqual({ detached: false, windowsHide: true });

    const ran: { file: string; args: readonly string[] }[] = [];
    const fake = ((file: string, args: readonly string[]) => {
      ran.push({ file, args });
      return { on: () => undefined };
    }) as unknown as typeof spawn;
    let killed = 0;
    killTree({ pid: 4321, kill: () => (killed++, true) }, "win32", fake);
    expect(ran).toEqual([{ file: "taskkill", args: ["/pid", "4321", "/T", "/F"] }]);
    expect(killed).toBe(0);
    killTree({ pid: undefined, kill: () => (killed++, true) }, "win32", fake);
    expect(ran).toHaveLength(1);
    // No group has this id, so the one process is ended instead.
    killTree({ pid: 2 ** 22 + 12345, kill: () => (killed++, true) }, "linux", fake);
    expect(killed).toBe(1);
  });
});

describe("bubblewrap's arguments", () => {
  const base = ["--die-with-parent", "--unshare-net", "--unshare-pid", "--unshare-ipc", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--bind", "/tmp/own", "/tmp"];
  const kinds = (dirs: string[], files: string[] = []) => (target: string) => (dirs.includes(target) ? "dir" : files.includes(target) ? "file" : null);

  it("give a command the workspace and a /tmp of its own to write, and nothing else", () => {
    const { args, made } = bubblewrapArgs(
      { writable: ["/work/app", "/work/gone"], protected: ["/work/app/.git/hooks", "/work/app/.git/config", "/work/app/.git/commondir", "/home/ada/.neobot"], unreadable: ["/home/ada/.ssh", "/home/ada/.netrc", "/home/ada/.aws"] },
      "/tmp/own",
      kinds(["/var/tmp", "/run/user", "/work/app", "/work/app/.git", "/work/app/.git/hooks", "/home/ada/.neobot", "/home/ada/.ssh"], ["/work/app/.git/config", "/home/ada/.netrc"]),
    );
    expect(args).toEqual([
      ...base,
      "--bind", "/tmp/own", "/var/tmp",
      "--tmpfs", "/run/user",
      "--bind", "/work/app", "/work/app",
      // All of .git at once, which also covers the commondir file that is not there to mount over.
      "--ro-bind", "/work/app/.git", "/work/app/.git",
      "--tmpfs", "/home/ada/.ssh", "--remount-ro", "/home/ada/.ssh",
      "--ro-bind", "/dev/null", "/home/ada/.netrc",
    ]);
    expect(made).toEqual([]);
  });

  it("put an empty read-only .git where there is none, and say so, so that it can be taken away again", () => {
    const { args, made } = bubblewrapArgs({ writable: ["/work/plain"], protected: ["/work/plain/.git/hooks", "/work/plain/.git/config"], unreadable: [] }, "/tmp/own", kinds(["/work/plain"]));
    expect(args).toEqual([...base, "--bind", "/work/plain", "/work/plain", "--tmpfs", "/work/plain/.git", "--remount-ro", "/work/plain/.git"]);
    expect(made).toEqual(["/work/plain/.git"]);
  });

  it("keep a worktree's repository read-only, though it was asked for as writable, and its .git file too", () => {
    const { args } = bubblewrapArgs(
      {
        writable: ["/trees/a/app", "/work/app/.git"],
        protected: ["/trees/a/app/.git/hooks", "/trees/a/app/.git", "/work/app/.git/hooks", "/work/app/.git/config", "/work/app/.git/worktrees/a/commondir"],
        unreadable: [],
      },
      "/tmp/own",
      kinds(["/trees/a/app", "/work/app/.git", "/work/app/.git/hooks"], ["/trees/a/app/.git", "/work/app/.git/config"]),
    );
    expect(args.slice(base.length)).toEqual([
      "--bind", "/trees/a/app", "/trees/a/app",
      "--bind", "/work/app/.git", "/work/app/.git",
      "--ro-bind", "/trees/a/app/.git", "/trees/a/app/.git",
      "--ro-bind", "/work/app/.git", "/work/app/.git",
    ]);
  });

  it("refuse a command they cannot hold to what is protected", () => {
    const limits = { writable: ["/work/app"], protected: ["/work/app/secrets.env"], unreadable: [] };
    expect(() => bubblewrapArgs(limits, "/tmp/own", kinds(["/work/app"]))).toThrow(/cannot keep \/work\/app\/secrets\.env from being made/);
    expect(bubblewrapArgs(limits, "/tmp/own", kinds(["/work/app"], ["/work/app/secrets.env"])).args.slice(-3)).toEqual(["--ro-bind", "/work/app/secrets.env", "/work/app/secrets.env"]);
  });

  it("go with a list of credentials that has Linux's keyrings in it", () => {
    expect(credentialPaths("/home/ada")).toEqual(expect.arrayContaining([path.join("/home/ada", ".ssh"), "/home/ada/.local/share/keyrings", "/home/ada/.password-store"]));
  });
});

const sandbox = await systemSandbox();

describe("the test a sandbox has to pass before it is used", () => {
  it("fails one that holds nothing", async () => {
    const open: CommandSandbox = { name: "none", wrap: async (command) => ({ file: "/bin/bash", args: ["-c", command] }) };
    expect(await holdsUp(open)).toBe(false);
    expect(await holdsUp(open, true)).toBe(false);
  });

  it("fails one whose command cannot be started", async () => {
    expect(await holdsUp({ name: "missing", wrap: async () => ({ file: "/nonexistent/sandbox", args: [] }) })).toBe(false);
  });

  it.skipIf(sandbox === null || process.platform !== "darwin")("passes Seatbelt, which leaves a command this computer's own network, and fails it when asked for none", async () => {
    expect(await holdsUp(sandbox as CommandSandbox, true)).toBe(true);
    expect(await holdsUp(sandbox as CommandSandbox, false)).toBe(false);
  });
});
