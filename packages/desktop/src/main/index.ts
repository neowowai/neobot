import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { defaultDataDir, EncryptedFileSecretStore, HostService, migrateLegacyDataDir, type SecretCipher } from "@neobot/host";
import type { HostEvent, Settings } from "@neobot/protocol";
import electronUpdater from "electron-updater";
import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  nativeImage,
  nativeTheme,
  Notification,
  safeStorage,
  session,
  shell,
  systemPreferences,
  type WebContents,
  webContents,
} from "electron";
import { type AppInfo, BROWSER_PARTITION, type ComputerAccess, type DataSubfolder, type ExternalApp, HOST_METHODS, IPC } from "../shared/ipc";
import { ElectronBrowserControl } from "./control/browser";
import { MacComputerControl } from "./control/computer";
import { createMacDriver } from "./control/mac-driver";
import { noteFor, noteLanguage } from "./notify";
import { findApps, launchCommand } from "./open-with";
import { TerminalManager, loginShell } from "./terminal";
import { UpdateController, type Updater } from "./updates";

app.setName("NeoBot");
const dataDir = defaultDataDir();
// A custom NEOBOT_HOME (development, tests) also gets its own Chromium profile and instance lock.
if (process.env.NEOBOT_HOME) app.setPath("userData", path.join(dataDir, "electron"));

const RENDERER_FILE = path.join(__dirname, "../renderer/index.html");
const rendererURL = process.env.ELECTRON_RENDERER_URL ?? pathToFileURL(RENDERER_FILE).href;

/**
 * Electron's safeStorage keeps the encryption key in the macOS Keychain, with DPAPI on Windows,
 * and in the desktop's keyring on Linux. Without a keyring Electron 45 says it can encrypt and
 * uses a password that is in its own source ("basic_text"), which keeps nothing secret.
 */
const keychainCipher: SecretCipher = {
  encrypt(plain) {
    const plainOnLinux = process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text";
    if (!safeStorage.isEncryptionAvailable() || plainOnLinux) {
      throw new Error("This computer offers no secure storage, so NeoBot will not save the key.");
    }
    return safeStorage.encryptString(plain);
  },
  decrypt: (data) => safeStorage.decryptString(data),
};

let host: HostService | null = null;
const terminals = new TerminalManager({ data: IPC.terminalData, exit: IPC.terminalExit });

const browserControl = new ElectronBrowserControl();
const computerControl = process.platform === "darwin" ? new MacComputerControl(createMacDriver()) : undefined;

/**
 * The updater, when this copy can update itself: a packaged app that was built with an update
 * address (electron-builder then writes app-update.yml into its resources), or any copy told
 * one with NEOBOT_UPDATE_FEED. electron-updater 6 is CommonJS, hence the default import.
 */
function appUpdater(): Updater | null {
  const feed = process.env.NEOBOT_UPDATE_FEED;
  const built = app.isPackaged && existsSync(path.join(process.resourcesPath, "app-update.yml"));
  if (!feed && !built) return null;
  const { autoUpdater } = electronUpdater;
  autoUpdater.logger = null;
  if (feed) {
    autoUpdater.setFeedURL({ provider: "generic", url: feed });
    // Without this, electron-updater 6 skips every check in an app that is not packaged.
    autoUpdater.forceDevUpdateConfig = true;
  }
  return autoUpdater as unknown as Updater;
}

const updates = new UpdateController(appUpdater(), (state) => {
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(IPC.updateChanged, state);
});

/** What notifications need of the settings; kept here because events arrive without them. */
let noteSettings: Pick<Settings, "notifications" | "language"> = { notifications: true, language: "system" };

/**
 * Tells the user about a task that finished or waits for them, unless they are looking at the
 * window. A notification that cannot be shown is given up on: the event still has to reach the window.
 */
function notifyUser(event: HostEvent): void {
  try {
    if (!noteSettings.notifications || !Notification.isSupported()) return;
    if (BrowserWindow.getAllWindows().some((window) => window.isFocused())) return;
    const title = "sessionId" in event ? (host?.sessionTitle(event.sessionId) ?? "") : "";
    const note = noteFor(event, { title, language: noteLanguage(noteSettings.language, app.getLocale()) });
    if (!note) return;
    const notification = new Notification({ title: note.title, body: note.body });
    notification.on("click", () => {
      const [window] = BrowserWindow.getAllWindows();
      if (!window) return;
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
      window.webContents.send(IPC.showSession, note.sessionId);
    });
    notification.show();
  } catch {
    // Nothing to do about it here, and nothing the user has to know.
  }
}

function broadcast(event: HostEvent): void {
  trackComputerUse(event);
  notifyUser(event);
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send(IPC.event, event);
}

/**
 * While a task controls the computer, NeoBot's window is usually behind the app it works in,
 * so its Stop button is out of reach. This shortcut works from anywhere.
 */
const STOP_SHORTCUT = "Command+Shift+Escape";
const usingComputer = new Set<string>();

function trackComputerUse(event: HostEvent): void {
  if (event.type === "agent" && event.event.type === "tool_start" && event.event.name === "computer") {
    if (usingComputer.size === 0) globalShortcut.register(STOP_SHORTCUT, stopComputerUse);
    usingComputer.add(event.sessionId);
  } else if (event.type === "run_end" && usingComputer.delete(event.sessionId) && usingComputer.size === 0) {
    globalShortcut.unregister(STOP_SHORTCUT);
  }
}

function stopComputerUse(): void {
  for (const sessionId of usingComputer) void host?.stop(sessionId);
  const [window] = BrowserWindow.getAllWindows();
  window?.show();
  app.focus({ steal: true });
}

function computerAccess(): ComputerAccess {
  const names = { appName: app.getName(), packaged: app.isPackaged };
  if (!computerControl) return { supported: false, accessibility: false, screen: false, ...names };
  return {
    ...names,
    supported: true,
    accessibility: systemPreferences.isTrustedAccessibilityClient(false),
    screen: systemPreferences.getMediaAccessStatus("screen") === "granted",
  };
}

function isOwnPage(raw: string): boolean {
  try {
    const url = new URL(raw);
    const own = new URL(rendererURL);
    return own.protocol === "file:" ? url.protocol === "file:" && url.pathname === own.pathname : url.origin === own.origin;
  } catch {
    return false;
  }
}

/** IPC is only answered for our own page, never for anything it navigated to. */
function fromOwnPage(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  return isOwnPage(event.senderFrame?.url ?? "");
}

function registerIpc(service: HostService): void {
  ipcMain.handle(IPC.call, async (event, method: unknown, args: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    const name = HOST_METHODS.find((m) => m === method);
    if (!name || !Array.isArray(args)) throw new Error(`Unknown host method ${String(method)}.`);
    const fn = service[name] as (...a: unknown[]) => Promise<unknown>;
    const result = await fn.apply(service, args);
    if (name === "updateSettings") applyTheme(result as Settings);
    return result;
  });

  ipcMain.handle(IPC.chooseFolder, async (event, raw: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    const window = BrowserWindow.fromWebContents(event.sender);
    const given = (raw ?? {}) as { defaultPath?: unknown; title?: unknown; buttonLabel?: unknown; workspace?: unknown };
    const options: Electron.OpenDialogOptions = {
      title: typeof given.title === "string" ? given.title : undefined,
      buttonLabel: typeof given.buttonLabel === "string" ? given.buttonLabel : undefined,
      properties: ["openDirectory", "createDirectory"],
      defaultPath: typeof given.defaultPath === "string" ? given.defaultPath : app.getPath("home"),
    };
    const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
    const dir = result.canceled ? null : (result.filePaths[0] ?? null);
    // Remembered so the file browser may show the folder before a task starts.
    if (dir && given.workspace !== false) await service.updateSettings({ lastWorkspace: dir });
    return dir;
  });

  const fileArgs = (event: IpcMainInvokeEvent, workspace: unknown, rel: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    return service.resolveWorkspacePath(String(workspace), String(rel));
  };
  ipcMain.handle(IPC.revealFile, async (event, workspace: unknown, rel: unknown) => {
    shell.showItemInFolder(await fileArgs(event, workspace, rel));
  });
  ipcMain.handle(IPC.openFile, async (event, workspace: unknown, rel: unknown) => {
    const error = await shell.openPath(await fileArgs(event, workspace, rel));
    if (error) throw new Error(error);
  });
  ipcMain.handle(IPC.openWithApps, async (event): Promise<ExternalApp[]> => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    return Promise.all(appsHere().map(async ({ id, name, kind, location }) => ({ id, name, kind, icon: await appIcon(location) })));
  });
  ipcMain.handle(IPC.openWith, async (event, appId: unknown, workspace: unknown, rel: unknown) => {
    const target = await fileArgs(event, workspace, rel);
    const found = appsHere().find((a) => a.id === appId);
    if (!found) throw new Error("That app is not on this computer.");
    const folder = found.kind === "terminal" && !(await stat(target)).isDirectory() ? path.dirname(target) : target;
    await launch(launchCommand(process.platform, found, folder));
  });
  ipcMain.handle(IPC.saveFileAs, async (event, workspace: unknown, rel: unknown) => {
    const source = await fileArgs(event, workspace, rel);
    const window = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.SaveDialogOptions = { defaultPath: path.join(app.getPath("downloads"), path.basename(source)) };
    const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return false;
    if (existsSync(result.filePath) && (await realpath(result.filePath)) === (await realpath(source))) return true;
    await copyFile(source, result.filePath);
    return true;
  });
  ipcMain.handle(IPC.fileURL, async (event, workspace: unknown, rel: unknown) => {
    return pathToFileURL(await fileArgs(event, workspace, rel)).href;
  });
  ipcMain.handle(IPC.openExternal, async (event, url: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    if (typeof url !== "string" || !isWebURL(url)) throw new Error("Only web addresses can be opened.");
    await shell.openExternal(url);
  });

  const userName = accountName();
  ipcMain.handle(IPC.appInfo, async (event): Promise<AppInfo> => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    return {
      version: app.getVersion(),
      dataDir,
      platform: process.platform,
      userName: await userName,
      projectsDir: path.join(app.getPath("documents"), "NeoBot"),
      homeDir: os.homedir(),
    };
  });

  // Terminals only start in a folder the user chose for a task, like the file browser.
  ipcMain.handle(IPC.terminalOpen, async (event, workspace: unknown, cols: unknown, rows: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    const cwd = await service.resolveWorkspacePath(String(workspace), "");
    return terminals.open(event.sender, cwd, Number(cols), Number(rows));
  });
  ipcMain.on(IPC.terminalWrite, (event, id: unknown, data: unknown) => {
    if (fromOwnPage(event) && typeof id === "string" && typeof data === "string") terminals.write(event.sender, id, data);
  });
  ipcMain.on(IPC.terminalResize, (event, id: unknown, cols: unknown, rows: unknown) => {
    if (fromOwnPage(event) && typeof id === "string") terminals.resize(event.sender, id, Number(cols), Number(rows));
  });
  ipcMain.on(IPC.terminalKill, (event, id: unknown) => {
    if (fromOwnPage(event) && typeof id === "string") terminals.kill(event.sender, id);
  });

  ipcMain.handle(IPC.browserAttach, (event, id: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    const guest = typeof id === "number" ? webContents.fromId(id) : undefined;
    const owner = event.sender;
    if (!guest || guest.getType() !== "webview" || guest.hostWebContents !== owner) throw new Error("That is not this window's browser.");
    browserControl.attach(guest, {
      reveal: () => {
        if (!owner.isDestroyed()) owner.send(IPC.browserReveal);
      },
    });
  });

  ipcMain.handle(IPC.computerAccess, (event) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    return computerAccess();
  });
  ipcMain.handle(IPC.computerAccessRequest, async (event, kind: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    if (!computerControl) return computerAccess();
    // macOS lists an app under a privacy setting only once the app has asked for it.
    if (kind === "accessibility") {
      systemPreferences.isTrustedAccessibilityClient(true);
      await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
    } else if (kind === "screen") {
      await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 16, height: 16 } }).catch(() => []);
      await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
    }
    return computerAccess();
  });

  ipcMain.handle(IPC.relaunch, (event) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    app.relaunch();
    app.quit();
  });

  const fromPage = <T,>(answer: () => T) => (event: IpcMainInvokeEvent) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    return answer();
  };
  ipcMain.handle(IPC.updateState, fromPage(() => updates.state));
  ipcMain.handle(IPC.updateCheck, fromPage(() => updates.check()));
  ipcMain.handle(IPC.updateDownload, fromPage(() => updates.download()));
  ipcMain.handle(IPC.updateInstall, fromPage(() => updates.install()));

  ipcMain.handle(IPC.openDataFolder, async (event, subfolder: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    const sub = DATA_SUBFOLDERS.find((s) => s === subfolder);
    const dir = sub ? path.join(dataDir, sub) : dataDir;
    await mkdir(dir, { recursive: true });
    await shell.openPath(dir);
  });

  ipcMain.handle(IPC.revealExtension, async (event, target: unknown) => {
    if (!fromOwnPage(event)) throw new Error("Refused: unknown sender.");
    const known = [...(await service.listSkills()).map((s) => s.path), ...(await service.listPlugins()).map((p) => p.path)];
    if (typeof target !== "string" || !known.includes(target)) throw new Error("That is not a skill or plugin folder.");
    shell.showItemInFolder(await realpath(target));
  });
}

function appsHere() {
  return findApps({ platform: process.platform, env: process.env, home: os.homedir(), exists: existsSync });
}

const appIcons = new Map<string, Promise<string | null>>();

/**
 * Electron 45's getFileIcon picks an icon by file type, so on macOS every bundle gets the generic
 * app icon and on Linux every executable a file's; Quick Look's thumbnail of a bundle is its own icon.
 */
function appIcon(location: string): Promise<string | null> {
  if (process.platform === "linux") return Promise.resolve(null);
  let icon = appIcons.get(location);
  if (!icon) {
    const image =
      process.platform === "darwin" ? nativeImage.createThumbnailFromPath(location, { width: 64, height: 64 }) : app.getFileIcon(location, { size: "normal" });
    icon = image.then(
      (found) => (found.isEmpty() ? null : found.toDataURL()),
      () => null,
    );
    appIcons.set(location, icon);
  }
  return icon;
}

/** `open` reports an app that cannot open the target, so macOS waits for it; elsewhere the app is left running on its own. */
function launch(command: { file: string; args: string[] }): Promise<void> {
  return new Promise((resolve, reject) => {
    if (process.platform === "darwin") {
      execFile(command.file, command.args, { timeout: 15_000, encoding: "utf8" }, (error, _stdout, stderr) =>
        error ? reject(new Error(String(stderr).trim() || error.message)) : resolve(),
      );
      return;
    }
    const child = spawn(command.file, command.args, { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

/** The page's CSS follows prefers-color-scheme, which Electron derives from themeSource. */
function applyTheme(settings: Settings): void {
  noteSettings = settings;
  nativeTheme.themeSource = settings.theme;
  const color = nativeTheme.shouldUseDarkColors ? DARK_BACKGROUND : LIGHT_BACKGROUND;
  for (const window of BrowserWindow.getAllWindows()) window.setBackgroundColor(color);
}

const DATA_SUBFOLDERS: readonly DataSubfolder[] = ["skills", "plugins"];

/** Node only knows the login name; macOS keeps the full name, which `id -F` prints. */
function accountName(): Promise<string> {
  const login = os.userInfo().username;
  if (process.platform !== "darwin") return Promise.resolve(login);
  return new Promise((resolve) => {
    execFile("id", ["-F"], { timeout: 2_000, encoding: "utf8" }, (error, stdout) => resolve((!error && String(stdout).trim()) || login));
  });
}

/**
 * An app opened from the Finder gets launchd's PATH (/usr/bin:/bin:/usr/sbin:/sbin), so
 * commands installed with Homebrew, nvm, pnpm and the like (npx, uvx, node) are not found,
 * neither by the agent's shell nor by connectors. Takes PATH, and any variable not already
 * set, from the user's login shell.
 */
function adoptLoginShellEnvironment(): Promise<void> {
  // Windows has one environment for every program; a Linux desktop starts apps with less than a terminal has, as the Finder does.
  if (process.platform === "win32") return Promise.resolve();
  const shell = loginShell().file;
  const marker = "__NEOBOT_ENV__";
  return new Promise((resolve) => {
    execFile(
      shell,
      ["-ilc", `printf '${marker}'; /usr/bin/env -0; printf '${marker}'`],
      { timeout: 5_000, encoding: "utf8", maxBuffer: 4_000_000 },
      (_error, stdout) => {
        const body = String(stdout ?? "").split(marker)[1];
        for (const entry of body?.split("\0") ?? []) {
          const eq = entry.indexOf("=");
          if (eq <= 0) continue;
          const name = entry.slice(0, eq);
          if (name === "PATH" || process.env[name] === undefined) process.env[name] = entry.slice(eq + 1);
        }
        resolve();
      },
    );
  });
}

const LIGHT_BACKGROUND = "#f6f7f9";
const DARK_BACKGROUND = "#161b22";

function isWebURL(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

/** What the built-in browser may show: web pages, local files, and a blank page. */
function isBrowsable(url: string): boolean {
  return isWebURL(url) || /^file:\/\//i.test(url) || url === "about:blank";
}

/**
 * The built-in browser is a <webview> in its own session. Whatever the page asks for, it
 * gets no preload, no Node, a sandbox, and only browsable URLs; it cannot reach the app.
 */
function hardenWebviews(contents: WebContents): void {
  contents.on("will-attach-webview", (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    params.partition = BROWSER_PARTITION;
    if (!isOwnPage(contents.getURL()) || !isBrowsable(params.src ?? "about:blank")) event.preventDefault();
  });
}

function configureBrowserGuest(guest: WebContents): void {
  guest.setWindowOpenHandler(({ url }) => {
    if (isBrowsable(url)) void guest.loadURL(url);
    return { action: "deny" };
  });
  guest.on("will-navigate", (event, url) => {
    if (!isBrowsable(url)) event.preventDefault();
  });
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 860,
    minHeight: 560,
    title: "NeoBot",
    show: false,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    // Windows and Linux would show a File/Edit/View bar above the app; Alt still brings it up.
    autoHideMenuBar: true,
    trafficLightPosition: { x: 16, y: 16 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? DARK_BACKGROUND : LIGHT_BACKGROUND,
    webPreferences: {
      preload: path.join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      webviewTag: true,
    },
  });
  hardenWebviews(window.webContents);
  window.once("ready-to-show", () => window.show());
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebURL(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (isOwnPage(url)) return;
    event.preventDefault();
    if (isWebURL(url)) void shell.openExternal(url);
  });
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void window.loadFile(RENDERER_FILE);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });

  // Windows shows a notification, and groups the app's windows, under this id; without it a notification names "electron.app.NeoBot".
  if (process.platform === "win32") app.setAppUserModelId("com.neobot.desktop");
  const loginEnvironment = adoptLoginShellEnvironment();
  void app.whenReady().then(async () => {
    await Promise.all([migrateLegacyDataDir(), loginEnvironment]);
    session.fromPartition(BROWSER_PARTITION).setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    app.on("web-contents-created", (_event, contents) => {
      if (contents.getType() === "webview") configureBrowserGuest(contents);
    });
    host = new HostService({
      dataDir,
      secrets: new EncryptedFileSecretStore(path.join(dataDir, "secrets.json"), keychainCipher),
      emit: broadcast,
      openExternal: async (url) => {
        if (!isWebURL(url)) throw new Error("Only web addresses can be opened.");
        await shell.openExternal(url);
      },
      browser: browserControl,
      computer: computerControl,
    });
    registerIpc(host);
    applyTheme(await host.getSettings());
    createWindow();
    updates.schedule();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
  app.on("before-quit", () => {
    updates.stop();
    globalShortcut.unregisterAll();
    terminals.killAll();
    host?.dispose();
  });
}
