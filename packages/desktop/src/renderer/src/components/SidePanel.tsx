import type { RepoState } from "@neobot/protocol";
import { Files, GitCompareArrows, Globe, SquareTerminal, X } from "lucide-react";
import { type PointerEvent as ReactPointerEvent, useCallback } from "react";
import { useI18n } from "../i18n";
import { BrowserView } from "./BrowserView";
import { ChangesView } from "./ChangesView";
import { FilesView } from "./FilesView";
import { TerminalView } from "./TerminalView";

export type PanelTab = "files" | "changes" | "browser" | "terminal";

export const PANEL_TABS: { id: PanelTab; icon: typeof Files; key: `panel.${PanelTab}` }[] = [
  { id: "files", icon: Files, key: "panel.files" },
  { id: "changes", icon: GitCompareArrows, key: "panel.changes" },
  { id: "browser", icon: Globe, key: "panel.browser" },
  { id: "terminal", icon: SquareTerminal, key: "panel.terminal" },
];

export const MIN_PANEL_WIDTH = 340;

interface SidePanelProps {
  open: boolean;
  tab: PanelTab;
  onTab(tab: PanelTab): void;
  onClose(): void;
  width: number;
  onWidth(width: number): void;
  workspace: string | null;
  sessionId: string | null;
  refreshKey: number;
  selectedFile: string | null;
  onSelectFile(path: string | null): void;
  selectedChange: string | null;
  onSelectChange(path: string | null): void;
  browserRequest: { url: string; nonce: number } | null;
  /** A task is using the browser right now. */
  browserControlled: boolean;
  changesCount: number;
  onChangesCount(count: number): void;
  repo: RepoState | null;
  onRepo(repo: RepoState): void;
  /** The task shown is working. */
  busy: boolean;
}

/**
 * Files, changes, a browser and a terminal beside the conversation. It stays mounted while
 * closed so the browser keeps its page and the terminal its shell.
 */
export function SidePanel(props: SidePanelProps) {
  const { open, tab, onTab, onClose, width, onWidth, workspace, sessionId, refreshKey } = props;
  const { t } = useI18n();
  const startResize = useCallback(
    (e: ReactPointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startWidth = width;
      const move = (ev: PointerEvent) => onWidth(startWidth + (startX - ev.clientX));
      const up = () => {
        document.body.classList.remove("resizing");
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      document.body.classList.add("resizing");
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    },
    [width, onWidth],
  );

  const compact = width < 620;
  return (
    <aside className={`side-panel ${open ? "" : "closed"}`} style={{ width: open ? width : 0 }} aria-hidden={!open}>
      <div className="panel-resizer" onPointerDown={startResize} title={t("panel.resize")} />
      <div className="panel-header drag">
        <div className="panel-tabs" role="tablist">
          {PANEL_TABS.map(({ id, icon: Icon, key }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`panel-tab ${tab === id ? "selected" : ""}`}
              onClick={() => onTab(id)}
            >
              <Icon size={14} />
              {t(key)}
              {id === "changes" && props.changesCount > 0 && <span className="count-badge">{props.changesCount}</span>}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button type="button" className="icon-button" onClick={onClose} aria-label={t("panel.close")} title={t("panel.close")}>
          <X size={16} />
        </button>
      </div>
      <div className="panel-body">
        <div className={`panel-page ${tab === "files" ? "" : "hidden"}`}>
          <FilesView workspace={workspace} selected={props.selectedFile} onSelect={props.onSelectFile} refreshKey={refreshKey} compact={compact} />
        </div>
        <div className={`panel-page ${tab === "changes" ? "" : "hidden"}`}>
          <ChangesView
            sessionId={sessionId}
            selected={props.selectedChange}
            onSelect={props.onSelectChange}
            refreshKey={refreshKey}
            compact={compact}
            onCount={props.onChangesCount}
            repo={props.repo}
            onRepo={props.onRepo}
            busy={props.busy}
          />
        </div>
        <div className={`panel-page ${tab === "browser" ? "" : "hidden"}`}>
          <BrowserView request={props.browserRequest} controlled={props.browserControlled} />
        </div>
        <div className={`panel-page ${tab === "terminal" ? "" : "hidden"}`}>
          <TerminalView workspace={workspace} active={open && tab === "terminal"} />
        </div>
      </div>
    </aside>
  );
}
