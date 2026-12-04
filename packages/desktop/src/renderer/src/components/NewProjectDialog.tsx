import type { ProjectAdded } from "@neobot/protocol";
import { FolderOpen, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useI18n } from "../i18n";
import { neobot } from "../neobot";
import { repoFolderName } from "../sidebar";
import { errorMessage, tildePath } from "../state";
import { Dialog } from "./Dialog";

/** An empty folder, or a clone of a git repository. */
export type NewProjectMode = "empty" | "clone";

const PARENT_KEY = "neobot.projectParent";

function readParent(fallback: string): string {
  try {
    return localStorage.getItem(PARENT_KEY) || fallback;
  } catch {
    return fallback;
  }
}

function storeParent(dir: string): void {
  try {
    localStorage.setItem(PARENT_KEY, dir);
  } catch {
    // A convenience only; the default place comes back next time.
  }
}

/** Makes a project folder, empty or cloned, in the default place or one the user picks. */
export function NewProjectDialog({
  mode,
  defaultParent,
  homeDir,
  separator,
  onClose,
  onCreated,
}: {
  mode: NewProjectMode;
  defaultParent: string;
  homeDir: string;
  separator: string;
  onClose(): void;
  onCreated(added: ProjectAdded): void;
}) {
  const { t } = useI18n();
  const cloning = mode === "clone";
  const [source, setSource] = useState("");
  const [typedName, setTypedName] = useState<string | null>(null);
  const [parent, setParent] = useState(() => readParent(defaultParent));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cloneId, setCloneId] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ text: string; percent: number | null } | null>(null);
  const closed = useRef(false);

  const name = typedName ?? (cloning ? repoFolderName(source) : "");
  const trimmed = name.trim();
  const ready = trimmed !== "" && (!cloning || source.trim() !== "") && !busy;

  useEffect(() => {
    if (!cloneId) return;
    return neobot.onEvent((event) => {
      if (event.type === "clone_progress" && event.id === cloneId) setProgress({ text: event.text, percent: event.percent });
    });
  }, [cloneId]);

  async function chooseParent() {
    const dir = await neobot.chooseFolder({
      defaultPath: parent,
      title: t("project.chooseLocation"),
      buttonLabel: t("dialog.choose"),
      workspace: false,
    });
    if (dir) setParent(dir);
  }

  async function create() {
    setBusy(true);
    setError(null);
    setProgress(null);
    const id = crypto.randomUUID();
    if (cloning) setCloneId(id);
    try {
      const added = cloning
        ? await neobot.cloneProject({ id, source: source.trim(), parent, name: trimmed })
        : await neobot.createProject(parent, trimmed);
      storeParent(parent);
      if (!closed.current) onCreated(added);
    } catch (err) {
      if (closed.current) return;
      setError(errorMessage(err));
      setBusy(false);
      setCloneId(null);
    }
  }

  // Closing the dialog while a clone runs stops it, so no clone is left running unseen.
  const close = () => {
    closed.current = true;
    if (cloneId) void neobot.cancelClone(cloneId);
    onClose();
  };

  const target = `${parent.replace(/[\\/]+$/, "")}${separator}${trimmed}`;
  return (
    <Dialog title={cloning ? t("project.cloneTitle") : t("project.createTitle")} onClose={close}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void create();
        }}
      >
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        {cloning && (
          <label className="field">
            <span className="field-label">{t("project.source")}</span>
            <input
              className="input mono"
              name="git-address"
              value={source}
              autoFocus
              spellCheck={false}
              autoComplete="off"
              disabled={busy}
              placeholder={t("project.sourcePlaceholder")}
              onChange={(e) => setSource(e.target.value)}
            />
            <span className="field-hint">{t("project.sourceHint")}</span>
          </label>
        )}
        <label className="field">
          <span className="field-label">{t("project.name")}</span>
          <input
            className="input"
            name="project-name"
            value={name}
            autoFocus={!cloning}
            spellCheck={false}
            maxLength={80}
            disabled={busy}
            placeholder={t("project.namePlaceholder")}
            onChange={(e) => setTypedName(cloning && e.target.value === "" ? null : e.target.value)}
          />
        </label>
        <div className="field">
          <span className="field-label">{t("project.location")}</span>
          <div className="project-location">
            <span className="project-location-path mono" title={parent}>
              {tildePath(parent, homeDir)}
            </span>
            <button type="button" className="button small" disabled={busy} onClick={() => void chooseParent()}>
              <FolderOpen size={14} />
              {t("project.changeLocation")}
            </button>
          </div>
          <span className="field-hint">
            {trimmed === ""
              ? t("project.locationHint")
              : t(cloning ? "project.willClone" : "project.willCreate", { path: tildePath(target, homeDir) })}
          </span>
        </div>
        {cloning && busy && (
          <div className="clone-progress" role="status">
            <div className={`clone-progress-track ${progress?.percent == null ? "indeterminate" : ""}`}>
              <span className="clone-progress-bar" style={progress?.percent == null ? undefined : { width: `${progress.percent}%` }} />
            </div>
            <span className="clone-progress-text mono">{progress?.text ?? t("project.cloneStarting")}</span>
          </div>
        )}
        <div className="dialog-actions">
          <button type="button" className="button ghost" onClick={close}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="button primary" disabled={!ready}>
            {busy && <LoaderCircle size={14} className="spin" />}
            {cloning ? (busy ? t("project.cloning") : t("project.cloneSubmit")) : t("project.createSubmit")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
