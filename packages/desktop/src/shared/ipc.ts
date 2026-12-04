import type { HostApi, HostEvent } from "@neobot/protocol";

export const IPC = {
  call: "neobot:call",
  event: "neobot:event",
  chooseFolder: "neobot:choose-folder",
  appInfo: "neobot:app-info",
  openDataFolder: "neobot:open-data-folder",
  revealFile: "neobot:reveal-file",
  openFile: "neobot:open-file",
  openWithApps: "neobot:open-with-apps",
  openWith: "neobot:open-with",
  saveFileAs: "neobot:save-file-as",
  fileURL: "neobot:file-url",
  openExternal: "neobot:open-external",
  revealExtension: "neobot:reveal-extension",
  terminalOpen: "neobot:terminal-open",
  terminalWrite: "neobot:terminal-write",
  terminalResize: "neobot:terminal-resize",
  terminalKill: "neobot:terminal-kill",
  terminalData: "neobot:terminal-data",
  terminalExit: "neobot:terminal-exit",
  browserAttach: "neobot:browser-attach",
  browserReveal: "neobot:browser-reveal",
  computerAccess: "neobot:computer-access",
  computerAccessRequest: "neobot:computer-access-request",
  relaunch: "neobot:relaunch",
  updateState: "neobot:update-state",
  updateCheck: "neobot:update-check",
  updateDownload: "neobot:update-download",
  updateInstall: "neobot:update-install",
  updateChanged: "neobot:update-changed",
  showSession: "neobot:show-session",
} as const;

/** The session the built-in browser keeps its cookies and storage in, apart from the app's own. */
export const BROWSER_PARTITION = "persist:neobot-browser";

/** The only host methods the renderer may call; main rejects any other name. */
export const HOST_METHODS = [
  "getSettings",
  "updateSettings",
  "updateProvider",
  "getKeyStatus",
  "checkKey",
  "listModels",
  "saveKey",
  "removeKey",
  "listSessions",
  "searchSessions",
  "createSession",
  "addProject",
  "createProject",
  "cloneProject",
  "cancelClone",
  "updateProject",
  "openSession",
  "send",
  "withdraw",
  "setSessionModel",
  "forkSession",
  "renameSession",
  "setSessionArchived",
  "deleteSession",
  "stop",
  "compact",
  "undo",
  "setPermissionMode",
  "listPermissionRules",
  "removePermissionRule",
  "answerPermission",
  "listDirectory",
  "readWorkspaceFile",
  "searchFiles",
  "listChanges",
  "getFileDiff",
  "getRepo",
  "getProjectRepo",
  "commitChanges",
  "suggestCommitMessage",
  "switchBranch",
  "pushBranch",
  "listCommands",
  "listMemories",
  "saveMemory",
  "removeMemory",
  "listHooks",
  "saveHook",
  "removeHook",
  "listSkills",
  "readSkill",
  "setSkillEnabled",
  "installSkill",
  "removeSkill",
  "listConnectors",
  "saveConnector",
  "importConnectors",
  "setConnectorEnabled",
  "removeConnector",
  "testConnector",
  "signInConnector",
  "signOutConnector",
  "listPlugins",
  "installPlugin",
  "setPluginEnabled",
  "removePlugin",
] as const satisfies readonly (keyof HostApi)[];

type Unlisted = Exclude<keyof HostApi, (typeof HOST_METHODS)[number]>;
const everyMethodListed: [Unlisted] extends [never] ? true : Unlisted = true;
void everyMethodListed;

export interface AppInfo {
  version: string;
  dataDir: string;
  platform: string;
  /** The computer account's full name, or its login name when it has none. */
  userName: string;
  /** Where a new project is made unless the user picks another place. */
  projectsDir: string;
  /** Shown as ~ in paths. */
  homeDir: string;
}

export interface ChooseFolderOptions {
  defaultPath: string | null;
  /** The page passes these in its language. */
  title: string;
  buttonLabel: string;
  /** False for a folder that is not where a task works, such as a skill to install, so it is not remembered as one. */
  workspace?: boolean;
}

/** What the operating system lets the app do towards controlling the computer. */
export interface ComputerAccess {
  /** False where NeoBot cannot control the computer at all (for now, anything but macOS). */
  supported: boolean;
  /** May post mouse and keyboard input (macOS: Accessibility). */
  accessibility: boolean;
  /** May capture the screen (macOS: Screen Recording). */
  screen: boolean;
  /** The name to look for in the system's privacy lists. */
  appName: string;
  /**
   * False when run from source: macOS then lists the program that started the app (a terminal,
   * an editor, or Electron) in place of `appName`.
   */
  packaged: boolean;
}

export type ComputerAccessKind = "accessibility" | "screen";

/**
 * Where an update of the app stands.
 * - `unsupported`: this copy cannot update itself: it runs from source, or was built without an update address.
 * - `idle`: no newer version is known; `checkedAt` is when that was last confirmed.
 * - `available`: a newer version exists and waits for the user to ask for it.
 * - `ready`: it is downloaded, and installed when the user restarts the app.
 */
export type UpdateState =
  | { status: "unsupported" }
  | { status: "idle"; checkedAt: string | null }
  | { status: "checking" }
  | { status: "available"; version: string }
  | { status: "downloading"; version: string; percent: number }
  | { status: "ready"; version: string }
  | { status: "error"; message: string };

/** The global shortcut that stops every task that is controlling the computer, shown as the user reads it. */
export const STOP_SHORTCUT_LABEL = "⌘⇧Esc";

/** A terminal is given the folder of what it opens. */
export type ExternalAppKind = "editor" | "terminal";

/** An app on this computer that a project file or folder can be opened in. */
export interface ExternalApp {
  id: string;
  name: string;
  kind: ExternalAppKind;
  /** The app's own icon as a data: URL, where the system gives one. */
  icon: string | null;
}

/** Folders in the data folder that the page may open in Finder / Explorer. */
export type DataSubfolder = "skills" | "plugins";

/** What the preload script exposes to the page as `window.neobot`. */

export interface DesktopBridge extends HostApi {
  /** Node's name for the operating system: `darwin`, `win32`, `linux`… */
  platform: string;
  chooseFolder(options: ChooseFolderOptions): Promise<string | null>;
  appInfo(): Promise<AppInfo>;
  /** Opens the data folder, or one of its subfolders, creating it if needed. */
  openDataFolder(subfolder?: DataSubfolder): Promise<void>;
  /** Shows a skill's or plugin's folder in Finder / Explorer. */
  revealExtension(path: string): Promise<void>;
  /** Shows a project file in Finder / Explorer. */
  revealFile(workspace: string, path: string): Promise<void>;
  /** Opens a project file with the system's default app. */
  openFile(workspace: string, path: string): Promise<void>;
  /** The editors and terminals on this computer that `openWith` can use, editors first. */
  openWithApps(): Promise<ExternalApp[]>;
  /** Opens a project file or folder in one of `openWithApps()`; a terminal opens at its folder. */
  openWith(appId: string, workspace: string, path: string): Promise<void>;
  /** Asks where to save a copy of a project file and copies it there; false when the user cancels. */
  saveFileAs(workspace: string, path: string): Promise<boolean>;
  /** A file:// URL for a project file, for the built-in browser. */
  fileURL(workspace: string, path: string): Promise<string>;
  /** Opens a web address in the system browser. */
  openExternal(url: string): Promise<void>;
  onEvent(listener: (event: HostEvent) => void): () => void;
  /** Starts the user's shell in a project folder and returns the terminal's id. */
  terminalOpen(workspace: string, cols: number, rows: number): Promise<string>;
  terminalWrite(id: string, data: string): void;
  terminalResize(id: string, cols: number, rows: number): void;
  terminalKill(id: string): void;
  onTerminalData(listener: (id: string, data: string) => void): () => void;
  onTerminalExit(listener: (id: string, exitCode: number) => void): () => void;
  /** Names the Browser panel's page, by its webContents id, as the one the agent's browser tools drive. */
  browserAttach(webContentsId: number): Promise<void>;
  /** The agent is about to use the browser and needs the Browser panel on screen. */
  onBrowserReveal(listener: () => void): () => void;
  computerAccess(): Promise<ComputerAccess>;
  /** Asks the system for the permission, or opens the settings pane where the user grants it. */
  requestComputerAccess(kind: ComputerAccessKind): Promise<ComputerAccess>;
  /** Where a file the user dropped, pasted or picked is on this computer; empty when it is not a file on disk. */
  pathForFile(file: File): string;
  /** Quits and starts the app again; macOS applies a new Screen Recording permission only then. */
  relaunch(): Promise<void>;
  updateState(): Promise<UpdateState>;
  checkForUpdate(): Promise<UpdateState>;
  downloadUpdate(): Promise<UpdateState>;
  /** Quits and starts the downloaded version; false when none is ready. */
  installUpdate(): Promise<boolean>;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  /** The user clicked a notification about a task, which should now be the one on screen. */
  onShowSession(listener: (sessionId: string) => void): () => void;
}
