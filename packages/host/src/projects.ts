import type { Project } from "@neobot/protocol";

export const MAX_PROJECTS = 200;
export const MAX_PROJECT_NAME = 80;

/**
 * The projects with `dir` among them and shown. `opened` also moves it to the top, for a folder
 * the user has just added or made. Past the limit, the projects opened longest ago are dropped,
 * hidden ones first.
 */
export function withProject(projects: readonly Project[], dir: string, now: string, opened: boolean): Project[] {
  const existing = projects.find((p) => p.path === dir);
  const next = existing
    ? projects.map((p) => (p === existing ? { ...p, hidden: false, openedAt: opened ? now : p.openedAt } : p))
    : [...projects, { path: dir, name: null, openedAt: now, hidden: false }];
  if (next.length <= MAX_PROJECTS) return next;
  const dropFirst = next
    .filter((p) => p.path !== dir)
    .sort((a, b) => Number(b.hidden) - Number(a.hidden) || a.openedAt.localeCompare(b.openedAt));
  const dropped = new Set(dropFirst.slice(0, next.length - MAX_PROJECTS));
  return next.filter((p) => !dropped.has(p));
}

/**
 * A name for a new project folder, trimmed. Refused when it is not a single folder name that
 * every system the app runs on accepts.
 */
export function projectFolderName(name: string): string {
  const trimmed = String(name).trim();
  if (trimmed === "") throw new Error("Give the project a name.");
  if (trimmed.length > MAX_PROJECT_NAME) throw new Error(`Keep the name under ${MAX_PROJECT_NAME} characters.`);
  if (trimmed === "." || trimmed === "..") throw new Error(`“${trimmed}” cannot be a folder name.`);
  // Windows refuses these characters and a name ending in a dot; / and \ would make a path.
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(trimmed) || trimmed.endsWith(".")) {
    throw new Error("A folder name cannot contain / \\ : * ? \" < > | or end with a dot.");
  }
  return trimmed;
}
