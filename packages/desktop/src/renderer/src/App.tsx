import {
  type HostEvent,
  type KeyStatus,
  type Language,
  type MessageAttachment,
  type MessageExtras,
  PROVIDER_IDS,
  type PermissionDecision,
  type PermissionMode,
  type CommandInfo,
  type Effort,
  type ProjectAdded,
  type ProviderId,
  type RepoState,
  type SessionSummary,
  type SessionView,
  type Settings,
} from "@neobot/protocol";
import { ArrowDownToLine, Clock, GitBranch, PanelLeft, SquarePen, Undo2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppInfo, UpdateState } from "../../shared/ipc";
import { AccountMenu } from "./components/AccountMenu";
import { type BuiltinCommand, Composer, type ProjectPicker, type SlashCommands, type WorktreePicker } from "./components/Composer";
import { CustomizePage } from "./components/CustomizePage";
import { Dialog } from "./components/Dialog";
import { Logo } from "./components/Logo";
import type { ModelPicker } from "./components/ModelMenu";
import { NewProjectDialog, type NewProjectMode } from "./components/NewProjectDialog";
import { Onboarding } from "./components/Onboarding";
import { PermissionCard } from "./components/PermissionCard";
import { SettingsPage, type SettingsSection } from "./components/SettingsPage";
import { MIN_PANEL_WIDTH, PANEL_TABS, type PanelTab, SidePanel } from "./components/SidePanel";
import { Sidebar } from "./components/Sidebar";
import { TodoPanel } from "./components/TodoPanel";
import { Transcript } from "./components/Transcript";
import { I18nProvider, type MessageKey, resolveLocale, useI18n } from "./i18n";
import { ANTHROPIC_MODELS, modelLabel, providerKey } from "./options";
import { type PanelActions, PanelContext, relativeTo } from "./panel";
import { listProjects, projectLabel } from "./sidebar";
import {
  afterRun,
  applyAgentEvent,
  endNotice,
  errorMessage,
  fromView,
  type SessionState,
  tildePath,
  upsertSummary,
  withNotice,
  withoutPending,
  withoutQueued,
  withPending,
  withQueued,
  withUserMessage,
} from "./state";
import { neobot } from "./neobot";

type KeyStatuses = Record<ProviderId, KeyStatus>;

interface Boot {
  settings: Settings;
  keyStatuses: KeyStatuses;
  info: AppInfo;
}

async function loadKeyStatuses(): Promise<KeyStatuses> {
  const statuses = await Promise.all(PROVIDER_IDS.map((p) => neobot.getKeyStatus(p)));
  return Object.fromEntries(statuses.map((s) => [s.provider, s])) as KeyStatuses;
}

export function App() {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const locale = resolveLocale(boot?.settings.language ?? "system");

  useEffect(() => {
    Promise.all([neobot.getSettings(), loadKeyStatuses(), neobot.appInfo()]).then(
      ([settings, keyStatuses, info]) => setBoot({ settings, keyStatuses, info }),
      (err: unknown) => setBootError(errorMessage(err)),
    );
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setSettings = useCallback((settings: Settings) => setBoot((b) => (b ? { ...b, settings } : b)), []);

  let content;
  if (bootError) content = <BootError detail={bootError} />;
  else if (!boot) content = <div className="splash" />;
  else if (!Object.values(boot.keyStatuses).some((s) => s.configured)) {
    content = (
      <Onboarding
        settings={boot.settings}
        onLanguage={(language: Language) => void neobot.updateSettings({ language }).then(setSettings)}
        onDone={(status, settings) =>
          setBoot({ ...boot, settings, keyStatuses: { ...boot.keyStatuses, [status.provider]: status } })
        }
      />
    );
  } else {
    content = <Workbench boot={boot} onSettings={setSettings} />;
  }
  return <I18nProvider locale={locale}>{content}</I18nProvider>;
}

function BootError({ detail }: { detail: string }) {
  const { t } = useI18n();
  return <div className="splash error">{t("boot.error", { detail })}</div>;
}

const SUGGESTIONS: MessageKey[] = ["home.suggest.explain", "home.suggest.bug", "home.suggest.tests"];

function readSidebarOpen(): boolean {
  try {
    return localStorage.getItem("neobot.sidebar") !== "closed";
  } catch {
    return true;
  }
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // A convenience only; the default comes back next time.
  }
}

const SIDEBAR_WIDTH = 264;
const MIN_MAIN_WIDTH = 420;

function clampPanelWidth(width: number, sidebarOpen: boolean): number {
  const max = window.innerWidth - (sidebarOpen ? SIDEBAR_WIDTH : 0) - MIN_MAIN_WIDTH;
  return Math.round(Math.max(MIN_PANEL_WIDTH, Math.min(width, max)));
}

function Workbench({ boot, onSettings }: { boot: Boot; onSettings(settings: Settings): void }) {
  const i18n = useI18n();
  const { t } = i18n;
  const { settings, info } = boot;
  const [keyStatuses, setKeyStatuses] = useState(boot.keyStatuses);
  const [summaries, setSummaries] = useState<SessionSummary[]>([]);
  const [sessions, setSessions] = useState<Record<string, SessionState>>({});
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftWorkspace, setDraftWorkspace] = useState<string | null>(settings.lastWorkspace);
  const [draftMode, setDraftMode] = useState<PermissionMode>(settings.permissionMode);
  const [draftRepo, setDraftRepo] = useState<RepoState | null>(null);
  const [draftWorktree, setDraftWorktree] = useState(() => readStored("neobot.worktree") === "on");
  const [repo, setRepo] = useState<RepoState | null>(null);
  const [commands, setCommands] = useState<CommandInfo[]>([]);
  const [settingsOpen, setSettingsOpen] = useState<SettingsSection | null>(null);
  const [customizing, setCustomizing] = useState(false);
  const [newProject, setNewProject] = useState<NewProjectMode | null>(null);
  const [deleting, setDeleting] = useState<SessionSummary | null>(null);
  const [appUpdate, setAppUpdate] = useState<UpdateState>({ status: "unsupported" });
  const [searchRequest, setSearchRequest] = useState(0);

  useEffect(() => {
    neobot.updateState().then(setAppUpdate, () => {});
    return neobot.onUpdateState(setAppUpdate);
  }, []);
  /** Messages that were still waiting when a run stopped, put back in the box of the task they were for. */
  const [restored, setRestored] = useState<{ sessionId: string; text: string; nonce: number } | null>(null);

  const [toast, setToast] = useState<{ text: string; tone: "info" | "error" } | null>(null);
  const [starting, setStarting] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(readSidebarOpen);
  const [seed, setSeed] = useState<{ text: string; nonce: number } | null>(null);
  const [modelLists, setModelLists] = useState<Partial<Record<ProviderId, string[]>>>({});
  const [loadingModels, setLoadingModels] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() => readStored("neobot.panel") === "open");
  const [panelTab, setPanelTab] = useState<PanelTab>(() => (readStored("neobot.panelTab") as PanelTab | null) ?? "files");
  const [panelWidth, setPanelWidth] = useState(() => Number(readStored("neobot.panelWidth")) || 560);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [selectedChange, setSelectedChange] = useState<string | null>(null);
  const [browserRequest, setBrowserRequest] = useState<{ url: string; nonce: number } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [changesCount, setChangesCount] = useState(0);
  const [, setViewport] = useState(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => store("neobot.panel", panelOpen ? "open" : "closed"), [panelOpen]);
  useEffect(() => store("neobot.panelTab", panelTab), [panelTab]);
  useEffect(() => store("neobot.panelWidth", String(panelWidth)), [panelWidth]);
  useEffect(() => {
    const onResize = () => setViewport((n) => n + 1);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  /** Files may have changed; refresh the panel, at most a few times a second. */
  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) return;
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      setRefreshKey((n) => n + 1);
    }, 400);
  }, []);

  const panelActions = useMemo<PanelActions>(
    () => ({
      openURL: (url) => {
        setBrowserRequest({ url, nonce: Date.now() });
        setPanelTab("browser");
        setPanelOpen(true);
      },
      openFile: (path) => {
        setSelectedFile(relativeTo(workspaceRef.current, path));
        setPanelTab("files");
        setPanelOpen(true);
      },
      openDiff: (path) => {
        setSelectedChange(path);
        setPanelTab("changes");
        setPanelOpen(true);
      },
    }),
    [],
  );

  function togglePanel(tab: PanelTab) {
    if (panelOpen && panelTab === tab) setPanelOpen(false);
    else {
      setPanelTab(tab);
      setPanelOpen(true);
    }
  }

  const patchSession = useCallback((id: string, update: (s: SessionState) => SessionState) => {
    setSessions((all) => {
      const current = all[id];
      return current ? { ...all, [id]: update(current) } : all;
    });
  }, []);

  const showToast = useCallback((text: string, tone: "info" | "error" = "info") => setToast({ text, tone }), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    try {
      localStorage.setItem("neobot.sidebar", sidebarOpen ? "open" : "closed");
    } catch {
      // Only a convenience; the sidebar just opens next time.
    }
  }, [sidebarOpen]);

  useEffect(() => {
    neobot.listSessions().then(setSummaries, (err: unknown) => showToast(errorMessage(err), "error"));
  }, [showToast]);

  useEffect(() => {
    return neobot.onBrowserReveal(() => {
      setCustomizing(false);
      setPanelTab("browser");
      setPanelOpen(true);
    });
  }, []);

  useEffect(() => {
    return neobot.onEvent((event: HostEvent) => {
      switch (event.type) {
        case "agent":
          patchSession(event.sessionId, (s) => applyAgentEvent(s, event.event));
          if (event.event.type === "tool_end") scheduleRefresh();
          break;
        case "permission_request":
          patchSession(event.sessionId, (s) => withPending(s, { requestId: event.requestId, request: event.request }));
          break;
        case "permission_settled":
          patchSession(event.sessionId, (s) => withoutPending(s, event.requestId));
          break;
        case "session_updated":
          setSummaries((list) => upsertSummary(list, event.session));
          patchSession(event.session.id, (s) => ({ ...s, title: event.session.title, updatedAt: event.session.updatedAt }));
          break;
        case "session_deleted":
          setSummaries((list) => list.filter((s) => s.id !== event.sessionId));
          setSessions(({ [event.sessionId]: _gone, ...rest }) => rest);
          setActiveId((current) => (current === event.sessionId ? null : current));
          break;
        case "run_end": {
          scheduleRefresh();
          const notice = endNotice(event.result, event.error);
          // Inside the update, so a message delivered a moment before the run ended is not taken for unsent.
          const settle = (view: SessionView | null) =>
            setSessions((all) => {
              const next = afterRun(all[event.sessionId], view);
              if (!next) return all;
              return { ...all, [event.sessionId]: notice ? withNotice(next, notice) : next };
            });
          // The saved history is the truth; streamed text can repeat when a broken stream is retried.
          neobot.openSession(event.sessionId).then(settle, () => settle(null));
          break;
        }
      }
    });
  }, [patchSession, scheduleRefresh]);

  const active = activeId ? sessions[activeId] : undefined;
  /** Where the task on screen works: its worktree when it has one. */
  const activeDir = active ? (active.worktree?.path ?? active.workspace) : null;
  const panelWorkspace = active ? activeDir : draftWorkspace;
  const workspaceRef = useRef(panelWorkspace);
  workspaceRef.current = panelWorkspace;

  useEffect(() => {
    setSelectedChange(null);
    setChangesCount(0);
    setRepo(null);
  }, [activeId]);

  // The agent commits and switches branches too, so the repository is read again whenever files may have changed.
  useEffect(() => {
    if (!activeId) return;
    let live = true;
    neobot.getRepo(activeId).then(
      (next) => live && setRepo(next),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [activeId, refreshKey]);

  useEffect(() => {
    setDraftRepo(null);
    if (activeId || !draftWorkspace) return;
    let live = true;
    neobot.getProjectRepo(draftWorkspace).then(
      (next) => live && setDraftRepo(next),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [activeId, draftWorkspace]);

  useEffect(() => store("neobot.worktree", draftWorktree ? "on" : "off"), [draftWorktree]);

  // A command is a file, which the agent or the user may have just written.
  useEffect(() => {
    if (!panelWorkspace) {
      setCommands([]);
      return;
    }
    let live = true;
    neobot.listCommands(panelWorkspace).then(
      (next) => live && setCommands(next),
      () => live && setCommands([]),
    );
    return () => {
      live = false;
    };
  }, [panelWorkspace, refreshKey]);

  // Text put back for one task is not for another; a task just branched off gets its own.
  useEffect(() => setRestored((kept) => (kept && kept.sessionId !== activeId ? null : kept)), [activeId]);

  const unsent = active?.unsent;
  useEffect(() => {
    if (!activeId || !unsent) return;
    setRestored({ sessionId: activeId, text: unsent, nonce: Date.now() });
    showToast(t("queue.restored"));
    patchSession(activeId, (s) => ({ ...s, unsent: undefined }));
  }, [activeId, unsent, patchSession, showToast, t]);

  // The context window is a provider setting, and an open task follows it.
  useEffect(() => {
    if (!activeId) return;
    neobot.openSession(activeId).then(
      (view) => patchSession(activeId, (s) => ({ ...s, contextWindow: view.contextWindow })),
      () => {},
    );
  }, [activeId, settings.providers, patchSession]);

  useEffect(() => {
    setSelectedFile(null);
  }, [panelWorkspace]);

  const openSession = useCallback(
    async (id: string) => {
      setCustomizing(false);
      setActiveId(id);
      if (sessions[id]) return;
      try {
        const view = await neobot.openSession(id);
        setSessions((all) => ({ ...all, [id]: all[id] ?? fromView(view) }));
      } catch (err) {
        showToast(errorMessage(err), "error");
        setActiveId(null);
      }
    },
    [sessions, showToast],
  );

  useEffect(() => {
    return neobot.onShowSession((id) => {
      setSettingsOpen(null);
      void openSession(id);
    });
  }, [openSession]);

  const projects = settings.projects;
  const projectEntries = useMemo(() => listProjects(summaries, projects), [summaries, projects]);
  const labelOf = (dir: string) => projectLabel(projects, dir);

  function startIn(workspace: string) {
    setDraftWorkspace(workspace);
    newTask();
  }

  function projectAdded(added: ProjectAdded) {
    onSettings(added.settings);
    startIn(added.project.path);
  }

  async function addExistingProject() {
    const dir = await neobot.chooseFolder({
      defaultPath: draftWorkspace,
      title: t("dialog.chooseFolder"),
      buttonLabel: t("dialog.choose"),
      workspace: false,
    });
    if (!dir) return;
    try {
      projectAdded(await neobot.addProject(dir));
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }

  async function addFolders(paths: string[]) {
    let last: ProjectAdded | null = null;
    for (const dir of paths) {
      try {
        last = await neobot.addProject(dir);
      } catch (err) {
        showToast(errorMessage(err), "error");
      }
    }
    if (last) projectAdded(last);
  }

  async function updateProject(workspace: string, patch: { name?: string | null; hidden?: boolean }) {
    try {
      onSettings(await neobot.updateProject(workspace, patch));
      return true;
    } catch (err) {
      showToast(errorMessage(err), "error");
      return false;
    }
  }

  async function removeProject(workspace: string) {
    const name = labelOf(workspace);
    if (!(await updateProject(workspace, { hidden: true }))) return;
    if (active?.workspace === workspace) newTask();
    if (draftWorkspace === workspace) setDraftWorkspace(projectEntries.find((p) => p.path !== workspace)?.path ?? null);
    showToast(t("project.removed", { name }));
  }

  function revealProject(workspace: string) {
    neobot.openFile(workspace, "").catch((err: unknown) => showToast(errorMessage(err), "error"));
  }

  async function send(text: string, extras: MessageExtras = {}, shown: MessageAttachment[] = []) {
    let id = activeId;
    if (!id) {
      if (!draftWorkspace) {
        await addExistingProject();
        return;
      }
      if (settings.providers[settings.provider].model === "") {
        setSettingsOpen("models");
        return;
      }
      setStarting(true);
      const inWorktree = draftWorktree && draftRepo !== null && draftRepo.head !== "";
      try {
        const view = await neobot.createSession(draftWorkspace, inWorktree ? { worktree: true, hint: text } : undefined);
        if (draftMode !== view.permissionMode) await neobot.setPermissionMode(view.id, draftMode);
        const started = view.unavailableConnectors.reduce(
          (state, c) =>
            withNotice(state, { type: "notice", tone: "error", key: "notice.connectorUnavailable", params: { name: c.name }, detail: c.detail }),
          fromView({ ...view, permissionMode: draftMode }),
        );
        setSessions((all) => ({ ...all, [view.id]: started }));
        setActiveId(view.id);
        id = view.id;
        neobot.getSettings().then(onSettings, () => {});
      } catch (err) {
        showToast(errorMessage(err), "error");
        return;
      } finally {
        setStarting(false);
      }
    }
    const sessionId = id;
    if (sessions[sessionId]?.busy) {
      const messageId = crypto.randomUUID();
      patchSession(sessionId, (s) => withQueued(s, { id: messageId, text: text.trim(), attachments: shown }));
      try {
        await neobot.send(sessionId, text, { ...extras, id: messageId });
      } catch (err) {
        patchSession(sessionId, (s) => withoutQueued(s, messageId));
        showToast(errorMessage(err), "error");
      }
      return;
    }
    patchSession(sessionId, (s) => withUserMessage(s, text.trim(), shown));
    try {
      await neobot.send(sessionId, text, extras);
    } catch (err) {
      patchSession(sessionId, (s) =>
        withNotice({ ...s, busy: false }, { type: "notice", tone: "error", key: "error.other", detail: errorMessage(err) }),
      );
    }
  }

  /** Moves the task on screen to another model; the host summarizes the conversation for it first. */
  async function switchModel(sessionId: string, provider: ProviderId, model: string) {
    patchSession(sessionId, (s) => ({ ...s, busy: true, progress: null }));
    try {
      await neobot.setSessionModel(sessionId, provider, model);
    } catch (err) {
      patchSession(sessionId, (s) => ({ ...s, busy: false }));
      showToast(errorMessage(err), "error");
    }
  }

  /** Starts again from one of the user's messages: a new task with what came before it, and its text in the box. */
  async function retryFrom(sessionId: string, workspace: string, item: { text: string; at?: number }) {
    if (item.at === undefined) return;
    if (item.at === 0) {
      // The first message has nothing before it: starting again from it is a new task in the same project.
      startIn(workspace);
      setSeed({ text: item.text, nonce: Date.now() });
      return;
    }
    try {
      const view = await neobot.forkSession(sessionId, item.at);
      setSessions((all) => ({ ...all, [view.id]: fromView(view) }));
      setCustomizing(false);
      setActiveId(view.id);
      setRestored({ sessionId: view.id, text: item.text, nonce: Date.now() });
      showToast(t("fork.done"));
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }

  async function compact(sessionId: string) {
    patchSession(sessionId, (s) => ({ ...s, busy: true, progress: null }));
    try {
      await neobot.compact(sessionId);
    } catch (err) {
      patchSession(sessionId, (s) => ({ ...s, busy: false }));
      showToast(errorMessage(err), "error");
    }
  }

  async function withdraw(sessionId: string, messageId: string) {
    try {
      if (await neobot.withdraw(sessionId, messageId)) patchSession(sessionId, (s) => withoutQueued(s, messageId));
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }

  const failed = (err: unknown) => showToast(errorMessage(err), "error");

  async function setPermissionMode(mode: PermissionMode) {
    if (!activeId) {
      setDraftMode(mode);
      return;
    }
    try {
      await neobot.setPermissionMode(activeId, mode);
      patchSession(activeId, (s) => ({ ...s, permissionMode: mode }));
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }

  async function answer(requestId: string, decision: PermissionDecision) {
    if (!activeId) return;
    const sessionId = activeId;
    patchSession(sessionId, (s) => withoutPending(s, requestId));
    try {
      await neobot.answerPermission(requestId, decision);
      if (decision === "allow-always") {
        // "Allow all edits" switches the session to auto-edit.
        const view = await neobot.openSession(sessionId);
        patchSession(sessionId, (s) => ({ ...s, permissionMode: view.permissionMode }));
      }
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }

  async function undo() {
    if (!activeId) return;
    try {
      const result = await neobot.undo(activeId);
      showToast(result ? i18n.tn("undo.done", result.files, { label: result.label }) : t("undo.nothing"));
    } catch (err) {
      showToast(errorMessage(err), "error");
    }
  }

  const newTask = useCallback(() => {
    setCustomizing(false);
    setActiveId(null);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.ctrlKey && e.key === "`") {
        e.preventDefault();
        setCustomizing(false);
        setPanelOpen((open) => !(open && panelTab === "terminal"));
        setPanelTab("terminal");
        return;
      }
      if (e.key === "n") {
        e.preventDefault();
        newTask();
      } else if (e.key === "k") {
        e.preventDefault();
        setSidebarOpen(true);
        setSearchRequest((n) => n + 1);
      } else if (e.key === ",") {
        e.preventDefault();
        setSettingsOpen("general");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newTask, panelTab]);

  const browserControlled = useMemo(
    () =>
      Object.values(sessions).some(
        (s) => s.busy && s.items.some((item) => item.type === "tool" && item.status === "running" && item.name.startsWith("browser_")),
      ),
    [sessions],
  );

  const busyIds = useMemo(() => new Set(Object.values(sessions).filter((s) => s.busy).map((s) => s.id)), [sessions]);

  const configured = PROVIDER_IDS.filter((p) => keyStatuses[p].configured);
  const modelPicker: ModelPicker = {
    loading: loadingModels,
    selected: `${settings.provider}::${settings.providers[settings.provider].model}`,
    options: configured.flatMap((p) => {
      const listed = p === "anthropic" ? ANTHROPIC_MODELS.map((m) => m.id) : (modelLists[p] ?? []);
      const current = settings.providers[p].model;
      const ids = current && !listed.includes(current) ? [current, ...listed] : listed;
      return ids.map((id, i) => ({
        value: `${p}::${id}`,
        label: modelLabel(id),
        section: i === 0 ? t(providerKey(p, "name")) : undefined,
      }));
    }),
    onOpen: () => {
      const missing = configured.filter((p) => p !== "anthropic" && modelLists[p] === undefined);
      if (missing.length === 0) return;
      setLoadingModels(true);
      void Promise.all(
        missing.map((p) =>
          neobot.listModels(p).then(
            (ids) => [p, ids] as const,
            () => [p, [] as string[]] as const,
          ),
        ),
      ).then((lists) => {
        setModelLists((all) => ({ ...all, ...Object.fromEntries(lists) }));
        setLoadingModels(false);
      });
    },
    onSelect: (value) => {
      const [chosen, ...rest] = value.split("::") as [ProviderId, ...string[]];
      const model = rest.join("::");
      void neobot
        .updateProvider(chosen, { model })
        .then(() => neobot.updateSettings({ provider: chosen }))
        .then(onSettings, (err: unknown) => showToast(errorMessage(err), "error"));
    },
    onSettings: () => setSettingsOpen("models"),
  };
  const changeEffort = (effort: Effort) =>
    void neobot.updateSettings({ effort }).then(onSettings, (err: unknown) => showToast(errorMessage(err), "error"));

  const projectPicker: ProjectPicker = {
    options: projectEntries.map(({ path, label }) => ({ value: path, label, description: tildePath(path, info.homeDir) })),
    onSelect: setDraftWorkspace,
    onCreate: () => setNewProject("empty"),
    onAddExisting: () => void addExistingProject(),
    onClone: () => setNewProject("clone"),
  };

  function runBuiltin(name: BuiltinCommand) {
    if (name === "new") newTask();
    else if (name === "plan") void setPermissionMode("plan");
    else if (name === "memory") setSettingsOpen("memory");
    else if (name === "undo") void undo();
    else if (active) void compact(active.id);
  }
  const canCompact = active !== undefined && !active.busy && active.items.length >= 2;
  const slash: SlashCommands = {
    builtins: active ? [...(canCompact ? (["compact"] as const) : []), "memory", "new", "plan", ...(active.busy ? [] : (["undo"] as const))] : ["memory", "plan"],
    custom: commands,
    onBuiltin: runBuiltin,
  };

  const pending = active?.pendingPermissions[0];
  const worktreePicker: WorktreePicker | undefined =
    draftRepo && draftRepo.head !== "" ? { on: draftWorktree, branch: draftRepo.branch, onChange: setDraftWorktree } : undefined;
  const provider = active ? active.provider : settings.provider;
  const keyMissing = !keyStatuses[provider].configured;
  const draftModel = settings.providers[settings.provider].model;

  const panelToggles = (
    <div className="panel-toggles">
      {PANEL_TABS.map(({ id, icon: Icon, key }) => (
        <button
          key={id}
          type="button"
          className={`icon-button ${panelOpen && panelTab === id ? "active" : ""}`}
          onClick={() => togglePanel(id)}
          aria-label={t(key)}
          aria-pressed={panelOpen && panelTab === id}
          title={t(key)}
        >
          <Icon size={16} />
          {id === "changes" && changesCount > 0 && <span className="dot-badge">{changesCount}</span>}
        </button>
      ))}
    </div>
  );

  const sidebarToggle = !sidebarOpen && (
    <div className="collapsed-actions">
      <button
        type="button"
        className="icon-button"
        onClick={() => setSidebarOpen(true)}
        aria-label={t("sidebar.toggle")}
        title={t("sidebar.toggle")}
      >
        <PanelLeft size={17} />
      </button>
      <button type="button" className="icon-button" onClick={newTask} aria-label={t("sidebar.newTask")} title={t("sidebar.newTask")}>
        <SquarePen size={16} />
      </button>
    </div>
  );

  return (
    <PanelContext.Provider value={panelActions}>
    <div className={`app platform-${info.platform} ${sidebarOpen ? "" : "sidebar-closed"}`}>
      {sidebarOpen && (
        <Sidebar
          sessions={summaries}
          projects={projects}
          activeId={customizing ? null : activeId}
          busyIds={busyIds}
          prefs={settings.sidebar}
          onPrefs={(sidebar) =>
            void neobot.updateSettings({ sidebar }).then(onSettings, (err: unknown) => showToast(errorMessage(err), "error"))
          }
          onNew={newTask}
          onNewIn={startIn}
          onOpen={(id) => void openSession(id)}
          onCreateProject={() => setNewProject("empty")}
          onAddProject={() => void addExistingProject()}
          onCloneProject={() => setNewProject("clone")}
          onAddFolders={(paths) => void addFolders(paths)}
          onNotice={(text) => showToast(text, "error")}
          onRenameProject={(workspace, name) => void updateProject(workspace, { name })}
          onRemoveProject={(workspace) => void removeProject(workspace)}
          onRevealProject={revealProject}
          onRenameSession={(id, title) => void neobot.renameSession(id, title).catch(failed)}
          onArchiveSession={(id, archived) =>
            void neobot.setSessionArchived(id, archived).then(() => archived && showToast(t("task.archivedNote")), failed)
          }
          onDeleteSession={setDeleting}
          searchRequest={searchRequest}
          footer={
            <>
              {(appUpdate.status === "available" || appUpdate.status === "downloading" || appUpdate.status === "ready") && (
                <button type="button" className="update-pill" onClick={() => setSettingsOpen("general")}>
                  <ArrowDownToLine size={14} />
                  <span>
                    {appUpdate.status === "ready"
                      ? t("update.pill.ready", { version: appUpdate.version })
                      : appUpdate.status === "downloading"
                        ? t("update.downloading", { version: appUpdate.version, percent: appUpdate.percent })
                        : t("update.available", { version: appUpdate.version })}
                  </span>
                </button>
              )}
            <AccountMenu
              userName={info.userName}
              detail={draftModel ? `${t(providerKey(settings.provider, "name"))} · ${modelLabel(draftModel)}` : t(providerKey(settings.provider, "name"))}
              version={info.version}
              language={settings.language}
              theme={settings.theme}
              onLanguage={(language) => void neobot.updateSettings({ language }).then(onSettings, (err: unknown) => showToast(errorMessage(err), "error"))}
              onTheme={(theme) => void neobot.updateSettings({ theme }).then(onSettings, (err: unknown) => showToast(errorMessage(err), "error"))}
              onSettings={setSettingsOpen}
              onDataFolder={() => void neobot.openDataFolder()}
            />
            </>
          }
          customizing={customizing}
          onCustomize={() => setCustomizing(true)}
          onCollapse={() => setSidebarOpen(false)}
        />
      )}
      <main className="main">
        <header className="main-header drag">
          {sidebarToggle}
          {active && !customizing && (
            <>
              <div className="header-title">
                <span className="title-text">{active.title}</span>
                <span className="header-folder" title={active.workspace}>
                  {labelOf(active.workspace)}
                </span>
                {repo && (
                  <span
                    className={`header-branch ${active.worktree ? "worktree" : ""}`}
                    title={active.worktree ? t("header.worktree", { path: tildePath(active.worktree.path, info.homeDir) }) : t("changes.branch")}
                  >
                    <GitBranch size={12} />
                    <span className="header-branch-name">{repo.branch ?? repo.head}</span>
                  </span>
                )}
              </div>
              <span className="spacer" />
              <button
                type="button"
                className="button ghost small"
                onClick={() => void undo()}
                disabled={active.busy}
                title={t("header.undoTip")}
              >
                <Undo2 size={14} />
                {t("header.undo")}
              </button>
            </>
          )}
          {(!active || customizing) && <span className="spacer" />}
          {!panelOpen && !customizing && panelToggles}
        </header>

        {keyMissing && !customizing && (
          <div className="banner" role="alert">
            {t("banner.noKey", { provider: t(providerKey(provider, "name")) })}
            <button type="button" className="link-button" onClick={() => setSettingsOpen("models")}>
              {t("banner.addKey")}
            </button>
          </div>
        )}

        {customizing ? (
          <CustomizePage onToast={showToast} />
        ) : active ? (
          <>
            <Transcript
              items={active.items}
              busy={active.busy}
              progress={active.progress}
              compacting={active.compacting}
              onOpenSettings={() => setSettingsOpen("models")}
              onRetryFrom={(item) => void retryFrom(active.id, active.workspace, item)}
            />
            <div className="composer-dock">
              {pending ? (
                <PermissionCard pending={pending} onAnswer={(d) => void answer(pending.requestId, d)} onSetup={() => setSettingsOpen("control")} />
              ) : (
                active.todos.length > 0 && <TodoPanel todos={active.todos} busy={active.busy} />
              )}
              {active.queued.length > 0 && (
                <div className="queued" role="group" aria-label={t("queue.label")}>
                  <div className="queued-head" title={t("queue.hint")}>
                    <Clock size={13} />
                    <span>{t("queue.label")}</span>
                    <span className="queued-hint">{t("queue.hint")}</span>
                  </div>
                  {active.queued.map((message) => (
                    <div key={message.id} className="queued-item">
                      <span className="queued-text">{message.text || (message.attachments ?? []).map((a) => a.name).join(", ")}</span>
                      <button
                        type="button"
                        className="icon-button small"
                        aria-label={t("queue.withdraw")}
                        title={t("queue.withdraw")}
                        onClick={() => void withdraw(active.id, message.id)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <Composer
                variant="session"
                workspace={activeDir}
                workspaceLabel={labelOf(active.workspace)}
                permissionMode={active.permissionMode}
                onPermissionMode={(m) => void setPermissionMode(m)}
                modelLabel={modelLabel(active.model)}
                effort={settings.effort}
                onEffort={changeEffort}
                modelPicker={
                  active.busy
                    ? undefined
                    : {
                        ...modelPicker,
                        selected: `${active.provider}::${active.model}`,
                        note: t("composer.switchModelNote"),
                        onSelect: (value) => {
                          const [chosen, ...rest] = value.split("::") as [ProviderId, ...string[]];
                          void switchModel(active.id, chosen, rest.join("::"));
                        },
                      }
                }
                context={{
                  tokens: active.contextTokens,
                  window: active.contextWindow,
                  spending: active.spending,
                  onCompact: active.busy || active.items.length < 2 ? undefined : () => void compact(active.id),
                }}
                busy={active.busy}
                slash={slash}
                queues
                seed={restored?.sessionId === active.id ? restored : null}
                disabled={keyMissing}
                onSend={(text, extras, shown) => void send(text, extras, shown)}
                onStop={() => void neobot.stop(active.id)}
                onNotice={(text) => showToast(text, "error")}
              />
            </div>
          </>
        ) : (
          <div className="home">
            <div className="home-center">
              <div className="home-mark">
                <Logo size={40} />
              </div>
              <h1 className="display">{t("home.greeting")}</h1>
              <p className="home-subtitle">{t("home.subtitle")}</p>
              <Composer
                variant="home"
                workspace={draftWorkspace}
                workspaceLabel={draftWorkspace ? labelOf(draftWorkspace) : undefined}
                projectPicker={projectPicker}
                worktreePicker={worktreePicker}
                permissionMode={draftMode}
                onPermissionMode={(m) => void setPermissionMode(m)}
                modelLabel={draftModel ? modelLabel(draftModel) : t("composer.noModel")}
                effort={settings.effort}
                onEffort={changeEffort}
                modelPicker={modelPicker}
                busy={starting}
                slash={slash}
                disabled={keyMissing}
                seed={seed}
                onSend={(text, extras, shown) => void send(text, extras, shown)}
                onStop={() => {}}
                onNotice={(text) => showToast(text, "error")}
              />
              <div className="suggestions">
                {SUGGESTIONS.map((key) => (
                  <button
                    key={key}
                    type="button"
                    className="suggestion"
                    onClick={() => setSeed({ text: t(key), nonce: Date.now() })}
                  >
                    {t(key)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
        {toast && (
          <div className={`toast ${toast.tone}`} role="status">
            {toast.text}
          </div>
        )}
      </main>

      <SidePanel
        open={panelOpen && !customizing}
        tab={panelTab}
        onTab={setPanelTab}
        onClose={() => setPanelOpen(false)}
        width={clampPanelWidth(panelWidth, sidebarOpen)}
        onWidth={(w) => setPanelWidth(clampPanelWidth(w, sidebarOpen))}
        workspace={panelWorkspace}
        sessionId={activeId}
        refreshKey={refreshKey}
        selectedFile={selectedFile}
        onSelectFile={setSelectedFile}
        selectedChange={selectedChange}
        onSelectChange={setSelectedChange}
        browserRequest={browserRequest}
        browserControlled={browserControlled}
        changesCount={changesCount}
        onChangesCount={setChangesCount}
        repo={active ? repo : null}
        onRepo={setRepo}
        busy={active?.busy ?? false}
      />

      {newProject && (
        <NewProjectDialog
          key={newProject}
          mode={newProject}
          defaultParent={info.projectsDir}
          homeDir={info.homeDir}
          separator={info.platform === "win32" ? "\\" : "/"}
          onClose={() => setNewProject(null)}
          onCreated={(added) => {
            setNewProject(null);
            projectAdded(added);
          }}
        />
      )}

      {deleting && (
        <Dialog title={t("task.deleteTitle")} onClose={() => setDeleting(null)}>
          <div className="dialog-form">
            <p className="dialog-text">{t("task.deleteBody", { title: deleting.title })}</p>
            {deleting.worktree && <p className="dialog-text">{t("task.deleteWorktree", { branch: deleting.worktree.branch })}</p>}
            <div className="dialog-actions">
              <button type="button" className="button ghost" onClick={() => setDeleting(null)}>
                {t("common.cancel")}
              </button>
              <button
                type="button"
                className="button danger"
                autoFocus
                onClick={() => {
                  setDeleting(null);
                  neobot.deleteSession(deleting.id).catch(failed);
                }}
              >
                {t("task.deleteConfirm")}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {settingsOpen && (
        <SettingsPage
          settings={settings}
          keyStatuses={keyStatuses}
          dataDir={info.dataDir}
          version={info.version}
          platform={info.platform}
          update={appUpdate}
          initialSection={settingsOpen}
          onSettings={(next) => {
            onSettings(next);
            setModelLists({});
            if (!activeId) setDraftMode(next.permissionMode);
          }}
          onKeyStatus={(status) => setKeyStatuses((all) => ({ ...all, [status.provider]: status }))}
          onTry={(text) => {
            setSettingsOpen(null);
            newTask();
            setSeed({ text, nonce: Date.now() });
          }}
          onClose={() => setSettingsOpen(null)}
        />
      )}

    </div>
    </PanelContext.Provider>
  );
}
