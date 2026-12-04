import path from "node:path";
import type { ExternalAppKind } from "../shared/ipc";

/**
 * An app a project file may be handed to. Only apps in this list can be launched: the page
 * names one by its id and never by a path or a command.
 */
interface AppSpec {
  id: string;
  name: string;
  kind: ExternalAppKind;
  /** macOS: bundle names, looked for in the Applications folders. */
  mac?: string[];
  /** Windows: an environment variable naming a folder, then the executable's path inside it. */
  win?: [base: string, rel: string][];
  /** Linux: commands, looked for on PATH. */
  linux?: string[];
  /** What follows the executable on Windows and Linux; the target alone when absent. */
  args?(target: string): string[];
}

const LOCAL = "LOCALAPPDATA";
const PROGRAMS = "ProgramFiles";

const CATALOG: AppSpec[] = [
  {
    id: "vscode",
    name: "VS Code",
    kind: "editor",
    mac: ["Visual Studio Code.app"],
    win: [
      [LOCAL, "Programs/Microsoft VS Code/Code.exe"],
      [PROGRAMS, "Microsoft VS Code/Code.exe"],
    ],
    linux: ["code"],
  },
  {
    id: "vscode-insiders",
    name: "VS Code Insiders",
    kind: "editor",
    mac: ["Visual Studio Code - Insiders.app"],
    win: [[LOCAL, "Programs/Microsoft VS Code Insiders/Code - Insiders.exe"]],
    linux: ["code-insiders"],
  },
  { id: "cursor", name: "Cursor", kind: "editor", mac: ["Cursor.app"], win: [[LOCAL, "Programs/cursor/Cursor.exe"]], linux: ["cursor"] },
  { id: "windsurf", name: "Windsurf", kind: "editor", mac: ["Windsurf.app"], win: [[LOCAL, "Programs/Windsurf/Windsurf.exe"]], linux: ["windsurf"] },
  { id: "trae", name: "Trae", kind: "editor", mac: ["Trae.app"], win: [[LOCAL, "Programs/Trae/Trae.exe"]] },
  { id: "trae-cn", name: "Trae CN", kind: "editor", mac: ["Trae CN.app"], win: [[LOCAL, "Programs/Trae CN/Trae CN.exe"]] },
  { id: "zed", name: "Zed", kind: "editor", mac: ["Zed.app"], linux: ["zed", "zeditor"] },
  {
    id: "sublime",
    name: "Sublime Text",
    kind: "editor",
    mac: ["Sublime Text.app"],
    win: [[PROGRAMS, "Sublime Text/sublime_text.exe"]],
    linux: ["subl"],
  },
  { id: "notepad-plus-plus", name: "Notepad++", kind: "editor", win: [[PROGRAMS, "Notepad++/notepad++.exe"]] },
  { id: "nova", name: "Nova", kind: "editor", mac: ["Nova.app"] },
  { id: "bbedit", name: "BBEdit", kind: "editor", mac: ["BBEdit.app"] },
  { id: "coteditor", name: "CotEditor", kind: "editor", mac: ["CotEditor.app"] },
  { id: "typora", name: "Typora", kind: "editor", mac: ["Typora.app"], win: [[PROGRAMS, "Typora/Typora.exe"]], linux: ["typora"] },
  { id: "xcode", name: "Xcode", kind: "editor", mac: ["Xcode.app"] },
  { id: "android-studio", name: "Android Studio", kind: "editor", mac: ["Android Studio.app"] },
  { id: "intellij", name: "IntelliJ IDEA", kind: "editor", mac: ["IntelliJ IDEA.app", "IntelliJ IDEA Ultimate.app"] },
  { id: "intellij-ce", name: "IntelliJ IDEA CE", kind: "editor", mac: ["IntelliJ IDEA CE.app", "IntelliJ IDEA Community Edition.app"] },
  { id: "webstorm", name: "WebStorm", kind: "editor", mac: ["WebStorm.app"] },
  { id: "pycharm", name: "PyCharm", kind: "editor", mac: ["PyCharm.app", "PyCharm Professional Edition.app"] },
  { id: "pycharm-ce", name: "PyCharm CE", kind: "editor", mac: ["PyCharm CE.app", "PyCharm Community Edition.app"] },
  { id: "goland", name: "GoLand", kind: "editor", mac: ["GoLand.app"] },
  { id: "clion", name: "CLion", kind: "editor", mac: ["CLion.app"] },
  { id: "rustrover", name: "RustRover", kind: "editor", mac: ["RustRover.app"] },
  { id: "phpstorm", name: "PhpStorm", kind: "editor", mac: ["PhpStorm.app"] },
  { id: "rubymine", name: "RubyMine", kind: "editor", mac: ["RubyMine.app"] },
  { id: "terminal", name: "Terminal", kind: "terminal", mac: ["Terminal.app"] },
  { id: "iterm", name: "iTerm2", kind: "terminal", mac: ["iTerm.app"] },
  { id: "ghostty", name: "Ghostty", kind: "terminal", mac: ["Ghostty.app"] },
  { id: "warp", name: "Warp", kind: "terminal", mac: ["Warp.app"] },
  {
    id: "windows-terminal",
    name: "Windows Terminal",
    kind: "terminal",
    win: [[LOCAL, "Microsoft/WindowsApps/wt.exe"]],
    args: (dir) => ["-d", dir],
  },
  { id: "gnome-terminal", name: "GNOME Terminal", kind: "terminal", linux: ["gnome-terminal"], args: (dir) => [`--working-directory=${dir}`] },
  { id: "konsole", name: "Konsole", kind: "terminal", linux: ["konsole"], args: (dir) => ["--workdir", dir] },
];

/** An app from the catalog that is on this computer, and where. */
export interface FoundApp {
  id: string;
  name: string;
  kind: ExternalAppKind;
  /** A macOS app bundle, or an executable elsewhere. */
  location: string;
}

export interface Machine {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  home: string;
  exists(file: string): boolean;
}

function macFolders(home: string): string[] {
  return ["/Applications", "/Applications/Utilities", path.posix.join(home, "Applications"), "/System/Applications", "/System/Applications/Utilities"];
}

function locate(spec: AppSpec, machine: Machine): string | null {
  const { platform, env, home, exists } = machine;
  const candidates =
    platform === "darwin"
      ? (spec.mac ?? []).flatMap((bundle) => macFolders(home).map((dir) => path.posix.join(dir, bundle)))
      : platform === "win32"
        ? (spec.win ?? []).flatMap(([base, rel]) => (env[base] ? [path.win32.join(env[base], rel)] : []))
        : (spec.linux ?? []).flatMap((command) =>
            (env.PATH ?? "")
              .split(":")
              .filter(Boolean)
              .map((dir) => path.posix.join(dir, command)),
          );
  return candidates.find(exists) ?? null;
}

/** The catalog's apps found on this computer, editors before terminals. */
export function findApps(machine: Machine): FoundApp[] {
  const found: FoundApp[] = [];
  for (const spec of CATALOG) {
    const location = locate(spec, machine);
    if (location) found.push({ id: spec.id, name: spec.name, kind: spec.kind, location });
  }
  return found;
}

/**
 * The program and arguments that open `target` in `found`: a file or folder in an editor, a
 * folder in a terminal. macOS opens bundles through LaunchServices with `open -a`.
 */
export function launchCommand(platform: NodeJS.Platform, found: FoundApp, target: string): { file: string; args: string[] } {
  if (platform === "darwin") return { file: "/usr/bin/open", args: ["-a", found.location, target] };
  const spec = CATALOG.find((s) => s.id === found.id);
  return { file: found.location, args: spec?.args?.(target) ?? [target] };
}
