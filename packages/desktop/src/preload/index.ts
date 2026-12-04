import type { HostApi, HostEvent } from "@neobot/protocol";
import { contextBridge, type IpcRendererEvent, ipcRenderer, webUtils } from "electron";
import { type DesktopBridge, HOST_METHODS, IPC, type UpdateState } from "../shared/ipc";

const host = Object.fromEntries(
  HOST_METHODS.map((method) => [method, (...args: unknown[]) => ipcRenderer.invoke(IPC.call, method, args)]),
) as unknown as HostApi;

const bridge: DesktopBridge = {
  ...host,
  platform: process.platform,
  chooseFolder: (options) => ipcRenderer.invoke(IPC.chooseFolder, options),
  appInfo: () => ipcRenderer.invoke(IPC.appInfo),
  openDataFolder: (subfolder) => ipcRenderer.invoke(IPC.openDataFolder, subfolder),
  revealExtension: (path) => ipcRenderer.invoke(IPC.revealExtension, path),
  revealFile: (workspace, path) => ipcRenderer.invoke(IPC.revealFile, workspace, path),
  openFile: (workspace, path) => ipcRenderer.invoke(IPC.openFile, workspace, path),
  openWithApps: () => ipcRenderer.invoke(IPC.openWithApps),
  openWith: (appId, workspace, path) => ipcRenderer.invoke(IPC.openWith, appId, workspace, path),
  saveFileAs: (workspace, path) => ipcRenderer.invoke(IPC.saveFileAs, workspace, path),
  fileURL: (workspace, path) => ipcRenderer.invoke(IPC.fileURL, workspace, path),
  openExternal: (url) => ipcRenderer.invoke(IPC.openExternal, url),
  onEvent: (listener) => {
    const handler = (_event: IpcRendererEvent, hostEvent: HostEvent) => listener(hostEvent);
    ipcRenderer.on(IPC.event, handler);
    return () => ipcRenderer.removeListener(IPC.event, handler);
  },
  terminalOpen: (workspace, cols, rows) => ipcRenderer.invoke(IPC.terminalOpen, workspace, cols, rows),
  terminalWrite: (id, data) => ipcRenderer.send(IPC.terminalWrite, id, data),
  terminalResize: (id, cols, rows) => ipcRenderer.send(IPC.terminalResize, id, cols, rows),
  terminalKill: (id) => ipcRenderer.send(IPC.terminalKill, id),
  onTerminalData: (listener) => {
    const handler = (_event: IpcRendererEvent, id: string, data: string) => listener(id, data);
    ipcRenderer.on(IPC.terminalData, handler);
    return () => ipcRenderer.removeListener(IPC.terminalData, handler);
  },
  onTerminalExit: (listener) => {
    const handler = (_event: IpcRendererEvent, id: string, exitCode: number) => listener(id, exitCode);
    ipcRenderer.on(IPC.terminalExit, handler);
    return () => ipcRenderer.removeListener(IPC.terminalExit, handler);
  },
  browserAttach: (webContentsId) => ipcRenderer.invoke(IPC.browserAttach, webContentsId),
  onBrowserReveal: (listener) => {
    const handler = () => listener();
    ipcRenderer.on(IPC.browserReveal, handler);
    return () => ipcRenderer.removeListener(IPC.browserReveal, handler);
  },
  computerAccess: () => ipcRenderer.invoke(IPC.computerAccess),
  requestComputerAccess: (kind) => ipcRenderer.invoke(IPC.computerAccessRequest, kind),
  // Electron 32 removed File.path; webUtils is its replacement and only exists in the preload script.
  pathForFile: (file) => webUtils.getPathForFile(file),
  relaunch: () => ipcRenderer.invoke(IPC.relaunch),
  updateState: () => ipcRenderer.invoke(IPC.updateState),
  checkForUpdate: () => ipcRenderer.invoke(IPC.updateCheck),
  downloadUpdate: () => ipcRenderer.invoke(IPC.updateDownload),
  installUpdate: () => ipcRenderer.invoke(IPC.updateInstall),
  onUpdateState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: UpdateState) => listener(state);
    ipcRenderer.on(IPC.updateChanged, handler);
    return () => ipcRenderer.removeListener(IPC.updateChanged, handler);
  },
  onShowSession: (listener) => {
    const handler = (_event: IpcRendererEvent, sessionId: string) => listener(sessionId);
    ipcRenderer.on(IPC.showSession, handler);
    return () => ipcRenderer.removeListener(IPC.showSession, handler);
  },
};

contextBridge.exposeInMainWorld("neobot", bridge);
