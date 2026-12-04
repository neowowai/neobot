import { describe, expect, it } from "vitest";
import { findApps, launchCommand, type Machine } from "../src/main/open-with";

function machine(platform: NodeJS.Platform, files: string[], env: NodeJS.ProcessEnv = {}): Machine {
  const present = new Set(files);
  return { platform, env, home: "/Users/me", exists: (file) => present.has(file) };
}

describe("findApps", () => {
  it("finds macOS bundles in the Applications folders, editors before terminals", () => {
    const found = findApps(
      machine("darwin", [
        "/System/Applications/Utilities/Terminal.app",
        "/Applications/iTerm.app",
        "/Applications/Visual Studio Code.app",
        "/Users/me/Applications/WebStorm.app",
      ]),
    );
    expect(found.map((a) => [a.id, a.kind, a.location])).toEqual([
      ["vscode", "editor", "/Applications/Visual Studio Code.app"],
      ["webstorm", "editor", "/Users/me/Applications/WebStorm.app"],
      ["terminal", "terminal", "/System/Applications/Utilities/Terminal.app"],
      ["iterm", "terminal", "/Applications/iTerm.app"],
    ]);
  });

  it("finds Windows programs under the folders the environment names", () => {
    const local = "C:\\Users\\me\\AppData\\Local";
    const found = findApps(
      machine("win32", [`${local}\\Programs\\cursor\\Cursor.exe`, `${local}\\Microsoft\\WindowsApps\\wt.exe`], { LOCALAPPDATA: local }),
    );
    expect(found.map((a) => a.id)).toEqual(["cursor", "windows-terminal"]);
  });

  it("finds Linux commands on PATH and nothing for a platform without a catalog entry", () => {
    expect(findApps(machine("linux", ["/usr/local/bin/code"], { PATH: "/usr/bin:/usr/local/bin" })).map((a) => a.location)).toEqual([
      "/usr/local/bin/code",
    ]);
    expect(findApps(machine("linux", ["/usr/local/bin/code"], {}))).toEqual([]);
  });
});

describe("launchCommand", () => {
  it("opens through LaunchServices on macOS and runs the program elsewhere", () => {
    const vscode = { id: "vscode", name: "VS Code", kind: "editor" as const, location: "/Applications/Visual Studio Code.app" };
    expect(launchCommand("darwin", vscode, "/p/a.ts")).toEqual({ file: "/usr/bin/open", args: ["-a", "/Applications/Visual Studio Code.app", "/p/a.ts"] });
    expect(launchCommand("linux", { ...vscode, location: "/usr/bin/code" }, "/p/a.ts")).toEqual({ file: "/usr/bin/code", args: ["/p/a.ts"] });
  });

  it("tells a terminal its folder the way it expects", () => {
    const wt = { id: "windows-terminal", name: "Windows Terminal", kind: "terminal" as const, location: "C:\\wt.exe" };
    expect(launchCommand("win32", wt, "C:\\p")).toEqual({ file: "C:\\wt.exe", args: ["-d", "C:\\p"] });
  });
});
