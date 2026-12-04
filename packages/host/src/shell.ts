import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

/** The program that runs the agent's commands and the user's hooks. */
export interface CommandShell {
  /** What the model is told it writes commands for. */
  name: "bash" | "sh" | "PowerShell";
  file: string;
  args(command: string): string[];
}

/**
 * The shell on this computer: bash where there is one, as the `bash` tool promises. On Windows
 * that is the bash Git for Windows installs; the `bash.exe` in System32 starts WSL, which works
 * in another file system, and is never used. Without Git's bash, commands go to Windows
 * PowerShell 5.1, which every Windows 10 and 11 has, and the model is told so.
 */
export function findShell(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = existsSync,
): CommandShell {
  const posix = (name: "bash" | "sh", file: string): CommandShell => ({ name, file, args: (command) => ["-c", command] });
  if (platform !== "win32") return exists("/bin/bash") ? posix("bash", "/bin/bash") : posix("sh", "/bin/sh");
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, "Programs") : undefined];
  const candidates = [env.NEOBOT_BASH, ...roots.map((root) => (root ? path.win32.join(root, "Git", "bin", "bash.exe") : undefined))];
  const bash = candidates.find((file): file is string => typeof file === "string" && file !== "" && exists(file));
  if (bash) return posix("bash", bash);
  return {
    name: "PowerShell",
    file: path.win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    args: (command) => ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", command],
  };
}

let found: CommandShell | null = null;

export function commandShell(): CommandShell {
  found ??= findShell();
  return found;
}

/**
 * How a program is started so that it can be ended with everything it started. POSIX gives it
 * a process group of its own; Windows has none to signal, and a detached process there would
 * open a console window.
 */
export function treeOptions(platform: NodeJS.Platform = process.platform): { detached: boolean; windowsHide: boolean } {
  return { detached: platform !== "win32", windowsHide: true };
}

/** Ends a program started with `treeOptions`, and whatever it started. */
export function killTree(child: Pick<ChildProcess, "pid" | "kill">, platform: NodeJS.Platform = process.platform, run: typeof spawn = spawn): void {
  if (child.pid === undefined) return;
  if (platform === "win32") {
    // taskkill /T ends the process and its descendants; /F because a console program gets no signal to end on.
    run("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => child.kill());
    return;
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}
