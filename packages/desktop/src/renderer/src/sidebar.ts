import type { Project, SessionSummary, SidebarSection, SidebarSettings } from "@neobot/protocol";

export interface TaskGroup {
  /** Stable across renders, for collapsing and expanding: `section:<id>`, `folder:<path>`, `date:<label>` or `all`. */
  key: string;
  kind: "section" | "folder" | "date" | "all" | "archived";
  label: string;
  /** The folder a folder group stands for. */
  workspace?: string;
  section?: SidebarSection;
  sessions: SessionSummary[];
  /** Tasks left out by the per-group limit. */
  hidden: number;
  /** Tasks in the group, shown or not. */
  total: number;
}

export interface ArrangeOptions {
  dayLabel(iso: string): string;
  /** Groups shown in full despite the limit, or every group. */
  expanded: ReadonlySet<string> | "all";
  /** Shown even when the limit would leave it out, so the open task stays visible. */
  keepVisible?: string | null;
  /** Listed as folders even without tasks; a hidden one takes its tasks out of the list. */
  projects?: readonly Project[];
  /** Lists archived tasks in a last group under this name; without it they are left out. */
  archivedLabel?: string;
}

/** A folder to work in, as the sidebar and the folder menu name it. */
export interface ProjectEntry {
  path: string;
  label: string;
}

/**
 * The projects, and folders of tasks that predate them, most recently active first: a folder's
 * activity is its newest task or when it was added, whichever is later. Hidden projects are left out.
 */
export function listProjects(
  sessions: readonly SessionSummary[],
  projects: readonly Project[],
  sortKey: (s: SessionSummary) => string = (s) => s.updatedAt,
): ProjectEntry[] {
  const hidden = new Set(projects.filter((p) => p.hidden).map((p) => p.path));
  const activity = new Map<string, string>();
  for (const p of projects) if (!p.hidden) activity.set(p.path, p.openedAt);
  for (const s of sessions) {
    if (hidden.has(s.workspace)) continue;
    const key = sortKey(s);
    if (key > (activity.get(s.workspace) ?? "")) activity.set(s.workspace, key);
  }
  const names = new Map(projects.map((p) => [p.path, p.name]));
  const dirs = [...activity.keys()].sort((a, b) => (activity.get(b) ?? "").localeCompare(activity.get(a) ?? ""));
  const labels = folderLabels(dirs);
  return dirs.map((path) => ({ path, label: names.get(path) ?? labels.get(path) ?? path }));
}

/** The folder name `git clone` would give a repository: the address's last part, without `.git`. */
export function repoFolderName(source: string): string {
  const address = source.trim().replace(/[?#].*$/, "").replace(/[\\/]+$/, "").replace(/\.git$/i, "");
  return address.split(/[/:]/).filter(Boolean).at(-1) ?? "";
}

/** What the sidebar calls a folder: the project's own name, or the folder's. */
export function projectLabel(projects: readonly Project[], dir: string): string {
  return projects.find((p) => p.path === dir)?.name ?? dir.split(/[\\/]/).filter(Boolean).at(-1) ?? dir;
}

/** The sidebar's task list: the user's sections first, then the other tasks grouped as chosen. */
export function arrangeSessions(all: readonly SessionSummary[], prefs: SidebarSettings, options: ArrangeOptions): TaskGroup[] {
  const projects = options.projects ?? [];
  const hiddenFolders = new Set(projects.filter((p) => p.hidden).map((p) => p.path));
  const visible = all.filter((s) => !hiddenFolders.has(s.workspace));
  const sessions = visible.filter((s) => !s.archived);
  const sortKey = (s: SessionSummary) => (prefs.sortBy === "created" ? s.createdAt : s.updatedAt);
  const sorted = [...sessions].sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  const byId = new Map(sorted.map((s) => [s.id, s]));
  const rank = new Map(sorted.map((s, i) => [s.id, i]));

  const groups: Omit<TaskGroup, "hidden" | "total">[] = [];
  const inSection = new Set<string>();
  for (const section of prefs.sections) {
    const members = section.sessionIds.flatMap((id) => {
      const session = byId.get(id);
      return session && !inSection.has(id) ? [session] : [];
    });
    for (const s of members) inSection.add(s.id);
    members.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
    groups.push({ key: `section:${section.id}`, kind: "section", label: section.name, section, sessions: members });
  }

  const rest = sorted.filter((s) => !inSection.has(s.id));
  if (prefs.groupBy === "folder") {
    const folders = new Map<string, SessionSummary[]>();
    for (const s of rest) folders.set(s.workspace, [...(folders.get(s.workspace) ?? []), s]);
    for (const { path, label } of listProjects(rest, projects, sortKey)) {
      groups.push({ key: `folder:${path}`, kind: "folder", label, workspace: path, sessions: folders.get(path) ?? [] });
    }
  } else if (prefs.groupBy === "date") {
    for (const s of rest) {
      const label = options.dayLabel(sortKey(s));
      const last = groups.at(-1);
      if (last?.kind === "date" && last.label === label) last.sessions.push(s);
      else groups.push({ key: `date:${label}`, kind: "date", label, sessions: [s] });
    }
  } else if (rest.length > 0) {
    groups.push({ key: "all", kind: "all", label: "", sessions: rest });
  }

  const archived = visible.filter((s) => s.archived).sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  if (options.archivedLabel !== undefined && archived.length > 0) {
    groups.push({ key: "archived", kind: "archived", label: options.archivedLabel, sessions: archived });
  }

  return groups.map((group) => limitGroup(group, prefs.limit, options));
}

function limitGroup(group: Omit<TaskGroup, "hidden" | "total">, limit: number | null, options: ArrangeOptions): TaskGroup {
  const total = group.sessions.length;
  const full = options.expanded === "all" || options.expanded.has(group.key);
  if (limit === null || full || total <= limit) return { ...group, hidden: 0, total };
  const shown = group.sessions.slice(0, limit);
  const kept = group.sessions.find((s, i) => i >= limit && s.id === options.keepVisible);
  if (kept) shown.push(kept);
  return { ...group, sessions: shown, hidden: total - shown.length, total };
}

/** A folder's name, or `parent/name` when two folders share a name. */
export function folderLabels(dirs: readonly string[]): Map<string, string> {
  const parts = (dir: string) => dir.split(/[\\/]/).filter(Boolean);
  const count = new Map<string, number>();
  for (const dir of dirs) {
    const name = parts(dir).at(-1) ?? dir;
    count.set(name, (count.get(name) ?? 0) + 1);
  }
  return new Map(
    dirs.map((dir) => {
      const p = parts(dir);
      const name = p.at(-1) ?? dir;
      return [dir, (count.get(name) ?? 0) > 1 && p.length > 1 ? `${p.at(-2)}/${name}` : name];
    }),
  );
}

/** Whether any group has tasks left out by the limit. */
export function hasHidden(groups: readonly TaskGroup[]): boolean {
  return groups.some((g) => g.hidden > 0);
}

/** The settings with a task moved into a section, out of any other. `sectionId` null takes it out of all. */
export function moveToSection(prefs: SidebarSettings, sessionId: string, sectionId: string | null): SidebarSettings {
  return {
    ...prefs,
    sections: prefs.sections.map((s) => {
      const without = s.sessionIds.filter((id) => id !== sessionId);
      return { ...s, sessionIds: s.id === sectionId ? [sessionId, ...without] : without };
    }),
  };
}
