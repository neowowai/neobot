import type { DesktopBridge } from "../../shared/ipc";

declare global {
  interface Window {
    neobot: DesktopBridge;
  }
}

export const neobot: DesktopBridge = window.neobot;
