import { Check, ChevronDown, Copy, Download, FolderOpen, SquareArrowOutUpRight, SquareCode, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ExternalApp } from "../../../shared/ipc";
import { useI18n } from "../i18n";
import { neobot } from "../neobot";
import { fullPath } from "../panel";
import { fileManagerKey } from "../platform";
import { errorMessage } from "../state";
import { useDismiss } from "./Menu";

const DEFAULT_APP = "default";
const CHOICE_KEY = "neobot.files.openWith";

let apps: Promise<ExternalApp[]> | null = null;

/** Apps can be installed while NeoBot runs, so the list is asked for again each time the menu opens. */
function loadApps(fresh: boolean): Promise<ExternalApp[]> {
  if (!apps || fresh) apps = neobot.openWithApps().catch(() => []);
  return apps;
}

const choiceListeners = new Set<() => void>();

function readChoice(): string | null {
  try {
    return localStorage.getItem(CHOICE_KEY);
  } catch {
    return null;
  }
}

function writeChoice(id: string): void {
  try {
    localStorage.setItem(CHOICE_KEY, id);
  } catch {
    // A convenience only: the first editor found is offered again next time.
  }
  for (const listener of choiceListeners) listener();
}

function subscribeChoice(listener: () => void): () => void {
  choiceListeners.add(listener);
  return () => choiceListeners.delete(listener);
}

/** The app the main button opens in: the one chosen last, else the first editor; null is the system's default app. */
function chosenApp(found: ExternalApp[] | null, choice: string | null): ExternalApp | null {
  if (!found || choice === DEFAULT_APP) return null;
  return found.find((a) => a.id === choice) ?? found.find((a) => a.kind === "editor") ?? null;
}

function AppIcon({ app, size }: { app: ExternalApp | null; size: number }) {
  if (app?.icon) return <img className="app-icon" src={app.icon} alt="" width={size} height={size} />;
  const Icon = !app ? SquareArrowOutUpRight : app.kind === "terminal" ? SquareTerminal : SquareCode;
  return <Icon size={size - 2} className="app-icon" />;
}

interface OpenWithProps {
  workspace: string;
  /** Relative to the workspace. */
  path: string;
  onError(message: string): void;
  onNotice(message: string): void;
}

/**
 * Opens a file in another app: the button uses the app chosen last, the arrow lists
 * every editor and terminal found, the default app, the file manager, and copying or saving the file.
 */
export function OpenWith({ workspace, path, onError, onNotice }: OpenWithProps) {
  const { t } = useI18n();
  const [found, setFound] = useState<ExternalApp[] | null>(null);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(root, open, close);
  const choice = useSyncExternalStore(subscribeChoice, readChoice);

  useEffect(() => {
    let live = true;
    void loadApps(false).then((list) => live && setFound(list));
    return () => {
      live = false;
    };
  }, []);

  const chosen = chosenApp(found, choice);
  const primaryName = chosen?.name ?? t("files.defaultApp");

  function openIn(app: ExternalApp | null) {
    close();
    writeChoice(app?.id ?? DEFAULT_APP);
    const opening = app ? neobot.openWith(app.id, workspace, path) : neobot.openFile(workspace, path);
    opening.catch((err: unknown) => onError(t("files.openFailed", { app: app?.name ?? t("files.defaultApp"), detail: errorMessage(err) })));
  }

  function toggle() {
    if (!open) void loadApps(true).then(setFound);
    setOpen(!open);
  }

  const run = (action: () => Promise<unknown>) => () => {
    close();
    action().catch((err: unknown) => onError(errorMessage(err)));
  };

  const editors = found?.filter((a) => a.kind === "editor") ?? [];
  const terminals = found?.filter((a) => a.kind === "terminal") ?? [];
  const appRow = (app: ExternalApp | null) => (
    <button key={app?.id ?? DEFAULT_APP} type="button" role="menuitem" className="menu-item" onClick={() => openIn(app)}>
      <AppIcon app={app} size={18} />
      <span className="menu-item-label">{app?.name ?? t("files.defaultApp")}</span>
      <span className="menu-check">{(app?.id ?? null) === (chosen?.id ?? null) && <Check size={14} />}</span>
    </button>
  );

  return (
    <div className={`open-with menu-root ${open ? "open" : ""}`} ref={root}>
      <button
        type="button"
        className="open-with-main"
        onClick={() => openIn(chosen)}
        title={t("files.openIn", { app: primaryName })}
        aria-label={t("files.openIn", { app: primaryName })}
      >
        <AppIcon app={chosen} size={16} />
        <span>{t("files.open")}</span>
      </button>
      <button
        type="button"
        className="open-with-more"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("files.openWith")}
        aria-label={t("files.openWith")}
      >
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="menu menu-below menu-end open-with-menu" role="menu" aria-label={t("files.openWith")}>
          {found === null && <div className="menu-placeholder">{t("files.findingApps")}</div>}
          {editors.map(appRow)}
          {terminals.length > 0 && <div className="menu-divider" />}
          {terminals.map(appRow)}
          <div className="menu-divider" />
          {appRow(null)}
          <button type="button" role="menuitem" className="menu-item" onClick={run(() => neobot.revealFile(workspace, path))}>
            <FolderOpen size={16} className="app-icon" />
            <span className="menu-item-label">{t("files.reveal", { app: t(fileManagerKey()) })}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={run(() => navigator.clipboard.writeText(fullPath(workspace, path, neobot.platform)).then(() => onNotice(t("files.pathCopied"))))}
          >
            <Copy size={16} className="app-icon" />
            <span className="menu-item-label">{t("files.copyPath")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="menu-item"
            onClick={run(() => neobot.saveFileAs(workspace, path).then((saved) => saved && onNotice(t("files.saved"))))}
          >
            <Download size={16} className="app-icon" />
            <span className="menu-item-label">{t("files.saveAs")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
