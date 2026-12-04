import type { MessageKey } from "./i18n";
import { neobot } from "./neobot";

/** The name of this system's file manager, for "Show in …" and "Open in …". */
export function fileManagerKey(): MessageKey {
  if (neobot.platform === "darwin") return "fileManager.darwin";
  if (neobot.platform === "win32") return "fileManager.win32";
  return "fileManager.other";
}
