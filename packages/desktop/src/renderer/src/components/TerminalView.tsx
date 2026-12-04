import { Eraser, RotateCcw, SquareTerminal } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef } from "react";
import { useI18n } from "../i18n";
import { folderName } from "../state";
import { terminalFor } from "../terminals";

/** The project folder's shell. `active` is whether the panel is showing it right now. */
export function TerminalView({ workspace, active }: { workspace: string | null; active: boolean }) {
  const { t } = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const session = useMemo(
    () =>
      workspace
        ? terminalFor(workspace, {
            exited: (code) => t("terminal.exited", { code }),
            failed: (detail) => t("terminal.failed", { detail }),
          })
        : null,
    // A folder's terminal keeps the messages it was made with.
    [workspace],
  );

  useEffect(() => session?.subscribe(rerender), [session]);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !session) return;
    el.appendChild(session.element);
    return () => session.element.remove();
  }, [session]);

  useEffect(() => {
    if (active) session?.show();
  }, [active, session]);

  useEffect(() => {
    const el = host.current;
    if (!el || !session) return;
    const observer = new ResizeObserver(() => (active ? session.show() : session.layout()));
    observer.observe(el);
    return () => observer.disconnect();
  }, [session, active]);

  if (!workspace || !session) return <div className="panel-empty">{t("terminal.noFolder")}</div>;
  return (
    <div className="terminal-view">
      <div className="terminal-toolbar">
        <SquareTerminal size={14} />
        <span className="terminal-folder" title={workspace}>
          {folderName(workspace)}
        </span>
        {session.status === "exited" && <span className="terminal-state">{t("terminal.stopped")}</span>}
        <span className="spacer" />
        <button type="button" className="icon-button small" onClick={() => session.clear()} aria-label={t("terminal.clear")} title={t("terminal.clear")}>
          <Eraser size={14} />
        </button>
        <button
          type="button"
          className="icon-button small"
          onClick={() => session.restart()}
          aria-label={t("terminal.restart")}
          title={t("terminal.restart")}
        >
          <RotateCcw size={14} />
        </button>
      </div>
      <div className="terminal-host" ref={host} />
    </div>
  );
}
