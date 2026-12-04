import type { PendingPermission, PermissionDecision } from "@neobot/protocol";
import { CircleAlert, FilePen, FolderSearch, Globe, ListChecks, MousePointerClick, NotebookPen, Plug, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import { type ComputerAccess, STOP_SHORTCUT_LABEL } from "../../../shared/ipc";
import { useI18n } from "../i18n";
import { neobot } from "../neobot";

const ICONS = { exec: Terminal, edit: FilePen, read: FolderSearch, connector: Plug, browser: Globe, computer: MousePointerClick, web: Globe, plan: ListChecks, memory: NotebookPen } as const;

export function PermissionCard({
  pending,
  onAnswer,
  onSetup,
}: {
  pending: PendingPermission;
  onAnswer(decision: PermissionDecision): void;
  /** Opens the page where the system's permissions for controlling the computer are set up. */
  onSetup(): void;
}) {
  const { t } = useI18n();
  const { kind, target, summary, outsideSandbox, canAllowAlways } = pending.request;
  const [access, setAccess] = useState<ComputerAccess | null>(null);

  useEffect(() => {
    if (kind !== "computer") return;
    let live = true;
    const refresh = () => void neobot.computerAccess().then((next) => live && setAccess(next), () => {});
    refresh();
    const timer = setInterval(refresh, 2000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [kind]);

  const missingAccess = kind === "computer" && access?.supported === true && !(access.accessibility && access.screen);
  const Icon = ICONS[kind];
  if (kind === "plan") {
    // The plan itself is in the conversation, just above.
    return (
      <div className="permission-card" role="alertdialog" aria-labelledby={`perm-${pending.requestId}`}>
        <div className="permission-head">
          <span className="permission-icon">
            <Icon size={15} />
          </span>
          <span id={`perm-${pending.requestId}`}>{t("permission.plan")}</span>
        </div>
        <p className="permission-hint plan">{t("permission.plan.hint")}</p>
        <div className="permission-actions">
          <button type="button" className="button ghost" onClick={() => onAnswer("deny")}>
            {t("permission.plan.deny")}
          </button>
          <span className="spacer" />
          <button type="button" className="button primary" onClick={() => onAnswer("allow")}>
            {t("permission.plan.allow")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="permission-card" role="alertdialog" aria-labelledby={`perm-${pending.requestId}`}>
      <div className="permission-head">
        <span className="permission-icon">
          <Icon size={15} />
        </span>
        <span id={`perm-${pending.requestId}`}>{t(`permission.${kind}`)}</span>
      </div>
      <pre className="permission-target">{kind === "connector" ? summary : target || summary}</pre>
      {kind === "memory" && <p className="permission-hint">{t(summary.startsWith("remember everywhere") ? "permission.memory.everywhere" : "permission.memory.project")}</p>}
      {(kind === "browser" || kind === "computer" || kind === "web") && target !== "" && summary !== target && (
        <p className="permission-detail">{summary}</p>
      )}
      {kind === "computer" && <p className="permission-hint">{t("permission.computer.hint", { shortcut: STOP_SHORTCUT_LABEL })}</p>}
      {outsideSandbox && (
        <div className="permission-warning" role="status">
          <CircleAlert size={15} />
          <span>{t("permission.exec.outsideSandbox")}</span>
        </div>
      )}
      {missingAccess && (
        <div className="permission-warning" role="status">
          <CircleAlert size={15} />
          <span>{t("permission.computer.missing")}</span>
          <button type="button" className="button small" onClick={onSetup}>
            {t("permission.computer.setup")}
          </button>
        </div>
      )}
      <div className="permission-actions">
        <button type="button" className="button ghost" onClick={() => onAnswer("deny")}>
          {t("permission.deny")}
        </button>
        <span className="spacer" />
        {canAllowAlways && (
          <button type="button" className="button" onClick={() => onAnswer("allow-always")}>
            {t(`permission.always.${kind}`)}
          </button>
        )}
        <button type="button" className="button primary" onClick={() => onAnswer("allow")}>
          {t("permission.allow")}
        </button>
      </div>
    </div>
  );
}
