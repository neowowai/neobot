import { DEFAULT_SIDEBAR, type Project, type SessionMatch, type SessionSummary, type SidebarSettings } from "@neobot/protocol";
import {
  Blocks,
  Check,
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  ListFilter,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Search,
  SquarePen,
  X,
} from "lucide-react";
import { type DragEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { filesOf } from "../attach";
import { useI18n } from "../i18n";
import { neobot } from "../neobot";
import { fileManagerKey } from "../platform";
import { arrangeSessions, hasHidden, moveToSection, projectLabel, type TaskGroup } from "../sidebar";
import { folderName } from "../state";
import { type Choice, ChoiceRow } from "./ChoiceRow";
import { Popover } from "./Popover";

interface SidebarProps {
  sessions: SessionSummary[];
  projects: Project[];
  activeId: string | null;
  busyIds: ReadonlySet<string>;
  prefs: SidebarSettings;
  onPrefs(next: SidebarSettings): void;
  onNew(): void;
  onNewIn(workspace: string): void;
  onOpen(id: string): void;
  /** Makes a new, empty project folder. */
  onCreateProject(): void;
  /** Adds a folder already on the computer. */
  onAddProject(): void;
  onCloneProject(): void;
  /** Folders dropped on the sidebar, to add as projects. */
  onAddFolders(paths: string[]): void;
  /** Something the user should know, such as a dropped file that is not a folder. */
  onNotice(text: string): void;
  /** Null shows the folder's own name again. */
  onRenameProject(workspace: string, name: string | null): void;
  onRemoveProject(workspace: string): void;
  onRevealProject(workspace: string): void;
  onRenameSession(id: string, title: string): void;
  onArchiveSession(id: string, archived: boolean): void;
  /** Asks first: the conversation is deleted for good. */
  onDeleteSession(session: SessionSummary): void;
  /** Changes each time the user asks for the search from elsewhere, such as with its shortcut. */
  searchRequest: number;
  /** What sits at the bottom: the account menu. */
  footer: ReactNode;
  /** The customize page is open in place of a task. */
  customizing: boolean;
  onCustomize(): void;
  onCollapse(): void;
}

interface Point {
  x: number;
  y: number;
}

type Naming =
  | { kind: "new"; moveSession?: string }
  | { kind: "rename"; sectionId: string }
  | { kind: "project"; workspace: string; label: string }
  | { kind: "session"; id: string; title: string };
type ContextTarget =
  | { kind: "session"; session: SessionSummary; at: Point }
  | { kind: "section"; sectionId: string; at: Point }
  | { kind: "project"; workspace: string; label: string; at: Point };

const COLLAPSED_KEY = "neobot.sidebar.collapsed";
const ARCHIVED_KEY = "neobot.sidebar.archived";

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function storeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch {
    // A convenience only; the default comes back next time.
  }
}
const MAX_SECTION_NAME = 80;

function readCollapsed(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

function storeCollapsed(keys: ReadonlySet<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]));
  } catch {
    // A convenience only; groups open again next time.
  }
}

export function Sidebar(props: SidebarProps) {
  const { sessions, projects, activeId, busyIds, prefs, onPrefs, onNew, onNewIn, onOpen, footer, customizing, onCustomize, onCollapse } = props;
  const i18n = useI18n();
  const { t } = i18n;
  const [expanded, setExpanded] = useState<ReadonlySet<string> | "all">(() => new Set());
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [menuAt, setMenuAt] = useState<Point | null>(null);
  const [addAt, setAddAt] = useState<Point | null>(null);
  const [context, setContext] = useState<ContextTarget | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [dropping, setDropping] = useState(false);
  const [showArchived, setShowArchived] = useState(() => readFlag(ARCHIVED_KEY));
  /** Null while the search is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const [matches, setMatches] = useState<SessionMatch[] | null>(null);

  useEffect(() => {
    if (props.searchRequest > 0) setQuery((current) => current ?? "");
  }, [props.searchRequest]);

  useEffect(() => {
    if (query === null || query.trim().length < 2) {
      setMatches(null);
      return;
    }
    let current = true;
    // Typing fast should not search for every letter.
    const timer = setTimeout(() => {
      neobot.searchSessions(query).then(
        (found) => current && setMatches(found),
        () => current && setMatches([]),
      );
    }, 150);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [query]);
  const dragDepth = useRef(0);

  const groups = useMemo(
    () =>
      arrangeSessions(sessions, prefs, {
        dayLabel: (iso) => i18n.dayGroup(iso),
        expanded,
        keepVisible: activeId,
        projects,
        archivedLabel: showArchived ? i18n.t("sidebar.archived") : undefined,
      }),
    [sessions, prefs, i18n, expanded, activeId, projects, showArchived],
  );
  const isDefaultView =
    prefs.groupBy === DEFAULT_SIDEBAR.groupBy && prefs.sortBy === DEFAULT_SIDEBAR.sortBy && prefs.limit === DEFAULT_SIDEBAR.limit;
  const nothingListed = groups.length === 0 && naming === null;
  const foldersWithTasks = useMemo(() => new Set(sessions.map((s) => s.workspace)), [sessions]);

  const closeMenu = useCallback(() => setMenuAt(null), []);
  const closeAdd = useCallback(() => setAddAt(null), []);
  const closeContext = useCallback(() => setContext(null), []);
  const below = (e: { currentTarget: HTMLElement }): Point => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: box.left, y: box.bottom + 6 };
  };

  const toggleCollapsed = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      storeCollapsed(next);
      return next;
    });
  const showMore = (key: string) => setExpanded((prev) => (prev === "all" ? prev : new Set(prev).add(key)));
  const showLess = (key: string) =>
    setExpanded((prev) => new Set([...(prev === "all" ? groups.map((g) => g.key) : prev)].filter((k) => k !== key)));

  function finishNaming(name: string | null) {
    const current = naming;
    setNaming(null);
    const trimmed = name?.trim().slice(0, MAX_SECTION_NAME) ?? "";
    if (current?.kind === "session") {
      if (trimmed !== "" && trimmed !== current.title) props.onRenameSession(current.id, trimmed);
      return;
    }
    if (current?.kind === "project") {
      if (name === null || trimmed === current.label) return;
      props.onRenameProject(current.workspace, trimmed === "" || trimmed === folderName(current.workspace) ? null : trimmed);
      return;
    }
    if (!current || trimmed === "") return;
    if (current.kind === "rename") {
      onPrefs({ ...prefs, sections: prefs.sections.map((s) => (s.id === current.sectionId ? { ...s, name: trimmed } : s)) });
      return;
    }
    const section = { id: crypto.randomUUID(), name: trimmed, sessionIds: [] };
    const next = { ...prefs, sections: [...prefs.sections, section] };
    onPrefs(current.moveSession ? moveToSection(next, current.moveSession, section.id) : next);
  }

  const renderGroup = (group: TaskGroup) => {
    const isCollapsed = collapsed.has(group.key);
    const { workspace } = group;
    const renaming =
      (naming?.kind === "rename" && naming.sectionId === group.section?.id) ||
      (naming?.kind === "project" && naming.workspace === workspace);
    const FolderIcon = isCollapsed ? Folder : FolderOpen;
    return (
      <section key={group.key} className={`session-group ${group.kind}`}>
        {group.kind !== "all" && (
          <div
            className={`session-group-head ${context?.kind === "project" && context.workspace === workspace ? "menu-open" : ""}`}
            onContextMenu={(e) => {
              const at = { x: e.clientX, y: e.clientY };
              if (group.section) setContext({ kind: "section", sectionId: group.section.id, at });
              else if (workspace) setContext({ kind: "project", workspace, label: group.label, at });
              else return;
              e.preventDefault();
            }}
          >
            {renaming ? (
              <NameInput
                initial={group.label}
                placeholder={workspace ? t("project.name") : t("sidebar.sectionName")}
                onDone={finishNaming}
              />
            ) : (
              <h2 className="session-group-title">
                <button
                  type="button"
                  className="session-group-toggle"
                  aria-expanded={!isCollapsed}
                  title={workspace ?? group.label}
                  onClick={() => toggleCollapsed(group.key)}
                >
                  {workspace && <FolderIcon size={14} className="session-group-icon" />}
                  <span className="session-group-label">{group.label}</span>
                  <ChevronDown size={13} className="session-group-caret" />
                </button>
              </h2>
            )}
            {workspace && !renaming && (
              <>
                <button
                  type="button"
                  className="icon-button small session-group-add"
                  aria-label={t("project.options", { name: group.label })}
                  title={t("project.options", { name: group.label })}
                  aria-haspopup="menu"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) =>
                    setContext(
                      context?.kind === "project" && context.workspace === workspace
                        ? null
                        : { kind: "project", workspace, label: group.label, at: below(e) },
                    )
                  }
                >
                  <MoreHorizontal size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button small session-group-add"
                  aria-label={t("sidebar.newTaskIn", { folder: group.label })}
                  title={t("sidebar.newTaskIn", { folder: group.label })}
                  onClick={() => onNewIn(workspace)}
                >
                  <Plus size={14} />
                </button>
              </>
            )}
          </div>
        )}
        {!isCollapsed && (
          <>
            {group.kind === "section" && group.total === 0 && <p className="session-empty small">{t("sidebar.sectionEmpty")}</p>}
            {group.kind === "folder" && group.total === 0 && !foldersWithTasks.has(workspace ?? "") && (
              <p className="session-empty small">{t("project.empty")}</p>
            )}
            {group.sessions.map((s) =>
              naming?.kind === "session" && naming.id === s.id ? (
                <NameInput key={s.id} initial={s.title} placeholder={t("task.name")} onDone={finishNaming} />
              ) : (
                <div
                  key={s.id}
                  className={`session-row ${context?.kind === "session" && context.session.id === s.id ? "menu-open" : ""}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContext({ kind: "session", session: s, at: { x: e.clientX, y: e.clientY } });
                  }}
                >
                  <button
                    type="button"
                    className={`session-item ${s.id === activeId ? "active" : ""}`}
                    onClick={() => onOpen(s.id)}
                    title={`${s.title}\n${s.workspace}`}
                  >
                    <span className="session-title-row">
                      {busyIds.has(s.id) && <span className="busy-dot" />}
                      <span className="session-title">{s.title}</span>
                    </span>
                    {group.kind !== "folder" && <span className="session-meta">{projectLabel(projects, s.workspace)}</span>}
                  </button>
                  <button
                    type="button"
                    className="icon-button small session-row-more"
                    aria-label={t("sidebar.taskOptions")}
                    title={t("sidebar.taskOptions")}
                    aria-haspopup="menu"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) =>
                      setContext(context?.kind === "session" && context.session.id === s.id ? null : { kind: "session", session: s, at: below(e) })
                    }
                  >
                    <MoreHorizontal size={14} />
                  </button>
                </div>
              ),
            )}
            {group.hidden > 0 && (
              <button type="button" className="session-more" onClick={() => showMore(group.key)}>
                {t("sidebar.showMore", { count: group.hidden })}
              </button>
            )}
            {group.hidden === 0 && prefs.limit !== null && group.total > prefs.limit && (
              <button type="button" className="session-more" onClick={() => showLess(group.key)}>
                {t("sidebar.showLess")}
              </button>
            )}
          </>
        )}
      </section>
    );
  };

  // A drop here adds projects; stopping it keeps the message box from also attaching what was dropped.
  const carriesFiles = (e: DragEvent) => e.dataTransfer.types.includes("Files");
  const onDragEnter = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.stopPropagation();
    dragDepth.current++;
    setDropping(true);
  };
  const onDragLeave = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.stopPropagation();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDropping(false);
  };
  const onDragOver = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDropping(false);
    const dropped = filesOf(e.dataTransfer);
    const folders = dropped.filter((d) => d.isFolder).map((d) => neobot.pathForFile(d.file)).filter((p) => p !== "");
    if (folders.length > 0) props.onAddFolders(folders);
    if (folders.length < dropped.length) props.onNotice(t("project.dropNotFolder"));
  };

  return (
    <aside className={`sidebar ${dropping ? "dropping" : ""}`} onDragEnter={onDragEnter} onDragLeave={onDragLeave} onDragOver={onDragOver} onDrop={onDrop}>
      {dropping && (
        <div className="sidebar-drop" aria-hidden="true">
          <FolderPlus size={22} />
          <span>{t("project.dropHere")}</span>
        </div>
      )}
      <div className="sidebar-top drag">
        <span className="spacer" />
        <button type="button" className="icon-button" onClick={onCollapse} aria-label={t("sidebar.toggle")} title={t("sidebar.toggle")}>
          <PanelLeft size={17} />
        </button>
      </div>
      <div className="sidebar-actions">
        <button type="button" className={`nav-item ${activeId === null && !customizing ? "active" : ""}`} onClick={onNew}>
          <SquarePen size={16} />
          <span className="nav-label">{t("sidebar.newTask")}</span>
          <kbd>⌘N</kbd>
        </button>
        <button type="button" className={`nav-item ${customizing ? "active" : ""}`} onClick={onCustomize} aria-current={customizing ? "page" : undefined}>
          <Blocks size={16} />
          <span className="nav-label">{t("sidebar.customize")}</span>
        </button>
      </div>
      <div className="session-list-head">
        <span className="session-list-title">{t("sidebar.tasks")}</span>
        <button
          type="button"
          className={`icon-button small ${query !== null ? "pressed" : ""}`}
          aria-label={t("sidebar.search")}
          title={`${t("sidebar.search")} (⌘K)`}
          aria-pressed={query !== null}
          onClick={() => setQuery(query === null ? "" : null)}
        >
          <Search size={15} />
        </button>
        <button
          type="button"
          className={`icon-button small ${addAt ? "pressed" : ""}`}
          aria-label={t("project.add")}
          title={t("project.add")}
          aria-haspopup="menu"
          aria-expanded={addAt !== null}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => setAddAt(addAt ? null : below(e))}
        >
          <FolderPlus size={15} />
        </button>
        <button
          type="button"
          className={`icon-button small ${menuAt ? "pressed" : ""}`}
          aria-label={t("sidebar.view")}
          title={t("sidebar.view")}
          aria-haspopup="menu"
          aria-expanded={menuAt !== null}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => setMenuAt(menuAt ? null : below(e))}
        >
          <ListFilter size={15} />
        </button>
      </div>
      {query !== null && (
        <div className="session-search">
          <Search size={14} className="session-search-icon" />
          <input
            className="session-search-input"
            autoFocus
            value={query}
            placeholder={t("sidebar.searchPlaceholder")}
            aria-label={t("sidebar.search")}
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              setQuery(null);
            }}
          />
          <button type="button" className="icon-button small" aria-label={t("sidebar.searchClose")} title={t("sidebar.searchClose")} onClick={() => setQuery(null)}>
            <X size={13} />
          </button>
        </div>
      )}
      {query !== null && query.trim().length >= 2 ? (
        <nav className="session-list" aria-label={t("sidebar.searchResults")}>
          {matches?.length === 0 && <p className="session-empty">{t("sidebar.searchNone")}</p>}
          {(matches ?? []).map(({ session, excerpt }) => (
            <button
              key={session.id}
              type="button"
              className={`session-item ${session.id === activeId ? "active" : ""}`}
              title={`${session.title}\n${session.workspace}`}
              onClick={() => {
                setQuery(null);
                onOpen(session.id);
              }}
            >
              <span className="session-title-row">
                <span className="session-title">{session.title}</span>
              </span>
              <span className="session-meta">
                {excerpt ?? `${projectLabel(projects, session.workspace)}${session.archived ? ` · ${t("sidebar.archived")}` : ""}`}
              </span>
            </button>
          ))}
        </nav>
      ) : (
      <nav className="session-list" aria-label={t("sidebar.recents")}>
        {nothingListed && (
          <div className="sidebar-empty">
            <p>{t("project.emptyList")}</p>
            <button type="button" className="button small" onClick={props.onCreateProject}>
              <FolderPlus size={14} />
              {t("project.create")}
            </button>
            <button type="button" className="button small ghost" onClick={props.onAddProject}>
              <FolderOpen size={14} />
              {t("project.useExisting")}
            </button>
            <button type="button" className="button small ghost" onClick={props.onCloneProject}>
              <GitBranch size={14} />
              {t("project.clone")}
            </button>
            <p className="sidebar-empty-hint">{t("project.dropTip")}</p>
          </div>
        )}
        {naming?.kind === "new" && (
          <div className="session-group">
            <NameInput placeholder={t("sidebar.sectionName")} onDone={finishNaming} />
          </div>
        )}
        {groups.map(renderGroup)}
      </nav>
      )}
      <div className="sidebar-bottom">{footer}</div>
      {menuAt && (
        <ViewMenu
          at={menuAt}
          prefs={prefs}
          onClose={closeMenu}
          onChange={(patch) => onPrefs({ ...prefs, ...patch })}
          onNewSection={() => setNaming({ kind: "new" })}
          showArchived={showArchived}
          onShowArchived={(on) => {
            setShowArchived(on);
            storeFlag(ARCHIVED_KEY, on);
          }}
          onRestore={isDefaultView ? null : () => onPrefs({ ...DEFAULT_SIDEBAR, sections: prefs.sections })}
          onViewAll={hasHidden(groups) ? () => setExpanded("all") : null}
        />
      )}
      {addAt && (
        <AddProjectMenu
          at={addAt}
          onClose={closeAdd}
          onCreate={props.onCreateProject}
          onAdd={props.onAddProject}
          onClone={props.onCloneProject}
        />
      )}
      {context?.kind === "project" ? (
        <ProjectMenu
          target={context}
          onClose={closeContext}
          onNewTask={() => onNewIn(context.workspace)}
          onReveal={() => props.onRevealProject(context.workspace)}
          onRename={() => {
            setCollapsed((prev) => {
              const next = new Set(prev);
              next.delete(`folder:${context.workspace}`);
              return next;
            });
            setNaming({ kind: "project", workspace: context.workspace, label: context.label });
          }}
          onRemove={() => props.onRemoveProject(context.workspace)}
        />
      ) : (
        context && (
          <ContextMenu
            target={context}
            prefs={prefs}
            onClose={closeContext}
            onMove={(sessionId, sectionId) => onPrefs(moveToSection(prefs, sessionId, sectionId))}
            onMoveToNew={(sessionId) => setNaming({ kind: "new", moveSession: sessionId })}
            onRename={(sectionId) => setNaming({ kind: "rename", sectionId })}
            onDelete={(sectionId) => onPrefs({ ...prefs, sections: prefs.sections.filter((s) => s.id !== sectionId) })}
            onRenameSession={(session) => setNaming({ kind: "session", id: session.id, title: session.title })}
            onArchiveSession={props.onArchiveSession}
            onDeleteSession={props.onDeleteSession}
          />
        )
      )}
    </aside>
  );
}

function NameInput({ initial = "", placeholder, onDone }: { initial?: string; placeholder: string; onDone(name: string | null): void }) {
  const [value, setValue] = useState(initial);
  const finished = useRef(false);
  const finish = (name: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(name);
  };
  return (
    <input
      className="input section-name-input"
      autoFocus
      value={value}
      maxLength={MAX_SECTION_NAME}
      placeholder={placeholder}
      aria-label={placeholder}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(value);
        if (e.key === "Escape") {
          e.stopPropagation();
          finish(null);
        }
      }}
      onBlur={() => finish(value)}
    />
  );
}

type Submenu = "group" | "sort" | "show";

function ViewMenu({
  at,
  prefs,
  onClose,
  onChange,
  onNewSection,
  showArchived,
  onShowArchived,
  onRestore,
  onViewAll,
}: {
  at: Point;
  prefs: SidebarSettings;
  onClose(): void;
  onChange(patch: Partial<SidebarSettings>): void;
  onNewSection(): void;
  showArchived: boolean;
  onShowArchived(on: boolean): void;
  /** Null when there is nothing to restore or to show. */
  onRestore: (() => void) | null;
  onViewAll: (() => void) | null;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<Submenu | null>(null);
  const limitLabel = (limit: SidebarSettings["limit"]) =>
    limit === null ? t("sidebar.show.all") : t("sidebar.show.limit", { count: limit });

  const submenus: { id: Submenu; label: string; options: Choice[] }[] = [
    {
      id: "group",
      label: t("sidebar.groupBy"),
      options: (["folder", "date", "none"] as const).map((groupBy) => ({
        label: t(`sidebar.group.${groupBy}`),
        selected: prefs.groupBy === groupBy,
        pick: () => onChange({ groupBy }),
      })),
    },
    {
      id: "sort",
      label: t("sidebar.sortBy"),
      options: (["updated", "created"] as const).map((sortBy) => ({
        label: t(`sidebar.sort.${sortBy}`),
        selected: prefs.sortBy === sortBy,
        pick: () => onChange({ sortBy }),
      })),
    },
    {
      id: "show",
      label: t("sidebar.show"),
      options: ([5, 10, 20, null] as const).map((limit) => ({
        label: limitLabel(limit),
        selected: prefs.limit === limit,
        pick: () => onChange({ limit }),
      })),
    },
  ];
  const act = (run: () => void) => () => {
    run();
    onClose();
  };

  return (
    <Popover at={at} onClose={onClose} label={t("sidebar.view")} className="view-menu">
      {submenus.map((menu) => (
        <ChoiceRow
          key={menu.id}
          label={menu.label}
          choices={menu.options}
          open={open === menu.id}
          onOpen={(isOpen) => setOpen(isOpen ? menu.id : null)}
          onPicked={onClose}
        />
      ))}
      <div className="menu-divider" onMouseEnter={() => setOpen(null)} />
      <button type="button" role="menuitem" className="menu-item" onMouseEnter={() => setOpen(null)} onClick={act(onNewSection)}>
        <span className="menu-item-label">{t("sidebar.newSection")}</span>
      </button>
      <div className="menu-divider" />
      <button type="button" role="menuitem" className="menu-item" disabled={!onRestore} onClick={onRestore ? act(onRestore) : undefined}>
        <span className="menu-item-label">{t("sidebar.restore")}</span>
      </button>
      <button type="button" role="menuitem" className="menu-item" disabled={!onViewAll} onClick={onViewAll ? act(onViewAll) : undefined}>
        <span className="menu-item-label">{t("sidebar.viewAll")}</span>
      </button>
      <button type="button" role="menuitemcheckbox" aria-checked={showArchived} className="menu-item" onClick={act(() => onShowArchived(!showArchived))}>
        <span className="menu-item-label">{t("sidebar.showArchived")}</span>
        <span className="menu-check">{showArchived && <Check size={15} />}</span>
      </button>
    </Popover>
  );
}

function AddProjectMenu({
  at,
  onClose,
  onCreate,
  onAdd,
  onClone,
}: {
  at: Point;
  onClose(): void;
  onCreate(): void;
  onAdd(): void;
  onClone(): void;
}) {
  const { t } = useI18n();
  const row = (Icon: typeof FolderPlus, label: string, description: string, run: () => void) => (
    <button
      type="button"
      role="menuitem"
      className="menu-item"
      onClick={() => {
        onClose();
        run();
      }}
    >
      <Icon size={16} className="menu-item-icon" />
      <span className="menu-item-text">
        <span className="menu-item-label">{label}</span>
        <span className="menu-item-description">{description}</span>
      </span>
    </button>
  );
  return (
    <Popover at={at} onClose={onClose} label={t("project.add")} className="add-project-menu">
      {row(FolderPlus, t("project.create"), t("project.createHint"), onCreate)}
      {row(FolderOpen, t("project.useExisting"), t("project.useExistingHint"), onAdd)}
      {row(GitBranch, t("project.clone"), t("project.cloneHint"), onClone)}
    </Popover>
  );
}

function ProjectMenu({
  target,
  onClose,
  onNewTask,
  onReveal,
  onRename,
  onRemove,
}: {
  target: Extract<ContextTarget, { kind: "project" }>;
  onClose(): void;
  onNewTask(): void;
  onReveal(): void;
  onRename(): void;
  onRemove(): void;
}) {
  const { t } = useI18n();
  const item = (label: string, run: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      className={`menu-item ${danger ? "danger" : ""}`}
      onClick={() => {
        onClose();
        run();
      }}
    >
      <span className="menu-item-label">{label}</span>
    </button>
  );
  return (
    <Popover at={target.at} onClose={onClose} label={target.label}>
      {item(t("sidebar.newTaskIn", { folder: target.label }), onNewTask)}
      {item(t("project.reveal", { app: t(fileManagerKey()) }), onReveal)}
      {item(t("sidebar.rename"), onRename)}
      <div className="menu-divider" />
      {item(t("project.remove"), onRemove, true)}
    </Popover>
  );
}

function ContextMenu({
  target,
  prefs,
  onClose,
  onMove,
  onMoveToNew,
  onRename,
  onDelete,
  onRenameSession,
  onArchiveSession,
  onDeleteSession,
}: {
  target: Exclude<ContextTarget, { kind: "project" }>;
  prefs: SidebarSettings;
  onClose(): void;
  onMove(sessionId: string, sectionId: string | null): void;
  onMoveToNew(sessionId: string): void;
  onRename(sectionId: string): void;
  onDelete(sectionId: string): void;
  onRenameSession(session: SessionSummary): void;
  onArchiveSession(id: string, archived: boolean): void;
  onDeleteSession(session: SessionSummary): void;
}) {
  const { t } = useI18n();
  const item = (key: string, label: string, run: () => void, danger = false) => (
    <button
      key={key}
      type="button"
      role="menuitem"
      className={`menu-item ${danger ? "danger" : ""}`}
      onClick={() => {
        run();
        onClose();
      }}
    >
      <span className="menu-item-label">{label}</span>
    </button>
  );

  if (target.kind === "section") {
    const name = prefs.sections.find((s) => s.id === target.sectionId)?.name ?? "";
    return (
      <Popover at={target.at} onClose={onClose} label={name}>
        {item("rename", t("sidebar.rename"), () => onRename(target.sectionId))}
        {item("delete", t("sidebar.deleteSection"), () => onDelete(target.sectionId), true)}
      </Popover>
    );
  }
  const { session } = target;
  const current = prefs.sections.find((s) => s.sessionIds.includes(session.id));
  return (
    <Popover at={target.at} onClose={onClose} label={session.title}>
      {item("rename", t("sidebar.rename"), () => onRenameSession(session))}
      {item("archive", t(session.archived ? "task.unarchive" : "task.archive"), () => onArchiveSession(session.id, !session.archived))}
      <div className="menu-divider" />
      {prefs.sections
        .filter((s) => s.id !== current?.id)
        .map((s) => item(s.id, t("sidebar.moveTo", { section: s.name }), () => onMove(session.id, s.id)))}
      {item("new", t("sidebar.moveToNew"), () => onMoveToNew(session.id))}
      {current && (
        <>
          <div className="menu-divider" />
          {item("remove", t("sidebar.removeFrom", { section: current.name }), () => onMove(session.id, null))}
        </>
      )}
      <div className="menu-divider" />
      {item("delete", t("task.delete"), () => onDeleteSession(session), true)}
    </Popover>
  );
}
