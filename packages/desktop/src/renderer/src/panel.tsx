import { createContext, useContext } from "react";

/** Lets anything in the conversation open a page, a file or a diff in the side panel. */
export interface PanelActions {
  openURL(url: string): void;
  openFile(path: string): void;
  openDiff(path: string): void;
}

export const PanelContext = createContext<PanelActions>({
  openURL: () => {},
  openFile: () => {},
  openDiff: () => {},
});

export function usePanel(): PanelActions {
  return useContext(PanelContext);
}

/** Turns what people type in an address bar into a URL. */
export function normalizeURL(input: string): string | null {
  const text = input.trim();
  if (text === "") return null;
  if (/^(https?|file):\/\//i.test(text) || text === "about:blank") return text;
  if (text.startsWith("/")) return `file://${encodeURI(text)}`;
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(text)) return `http://${text}`;
  if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(text)) return `https://${text}`;
  return null;
}

/**
 * The file a link in a reply points at: a relative or absolute path, or a file:// URL. An
 * anchor or query is dropped. Null for anything else, such as a web address.
 */
export function filePathFromHref(href: string): string | null {
  let path: string;
  if (/^file:\/\//i.test(href)) {
    if (!URL.canParse(href)) return null;
    path = new URL(href).pathname;
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) {
    return null;
  } else {
    path = href.replace(/[?#].*$/, "");
  }
  try {
    path = decodeURI(path);
  } catch {
    // Keep the path as written when it is not valid percent-encoding.
  }
  return path === "" ? null : path;
}

/** A path inside `root` as relative to it; other paths unchanged. */
export function relativeTo(root: string | null, path: string): string {
  if (!root || !path.startsWith("/")) return path;
  const prefix = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(prefix) ? path.slice(prefix.length) : path;
}

/** The folders that hold a project-relative path, outermost first; none for a path outside the project. */
export function ancestorsOf(path: string): string[] {
  const parts = path.split("/");
  if (path.startsWith("/") || parts.includes("..")) return [];
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

/** A project-relative path as a full one, written the way this system writes paths. */
export function fullPath(workspace: string, path: string, platform: string): string {
  if (path.startsWith("/")) return path;
  const sep = platform === "win32" ? "\\" : "/";
  const rel = platform === "win32" ? path.replaceAll("/", sep) : path;
  if (rel === "") return workspace;
  return workspace.endsWith(sep) ? `${workspace}${rel}` : `${workspace}${sep}${rel}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
