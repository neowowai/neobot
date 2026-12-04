import type { FileChange, FileDiff, RepoState } from "@neobot/protocol";
import { ArrowUp, Check, ChevronDown, ChevronLeft, ExternalLink, FileSearch, GitBranch, GitCommitHorizontal, LoaderCircle, Plus, RefreshCw, Sparkles } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { type MessageKey, useI18n } from "../i18n";
import { neobot } from "../neobot";
import { usePanel } from "../panel";
import { errorMessage } from "../state";
import { Popover } from "./Popover";
import { SplitHandle, splitStyle, useListWidth } from "./SplitHandle";

interface ChangesViewProps {
  sessionId: string | null;
  selected: string | null;
  onSelect(path: string | null): void;
  refreshKey: number;
  compact: boolean;
  onCount(count: number): void;
  /** The task's git repository, when its folder is in one: with it, changes can be committed and pushed from here. */
  repo: RepoState | null;
  onRepo(repo: RepoState): void;
  /** The agent is working: what it is in the middle of is not committed or switched away from. */
  busy: boolean;
}

type Working = "commit" | "push" | "suggest" | "branch";

export function ChangesView({ sessionId, selected, onSelect, refreshKey, compact, onCount, repo, onRepo, busy }: ChangesViewProps) {
  const [listWidth, setListWidth] = useListWidth("neobot.changes.listWidth");
  const { t } = useI18n();
  const [changes, setChanges] = useState<FileChange[] | { error: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [message, setMessage] = useState("");
  const [working, setWorking] = useState<Working | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [page, setPage] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    let live = true;
    neobot.listChanges(sessionId).then(
      (list) => {
        if (!live) return;
        setChanges(list);
        onCount(list.length);
      },
      (err: unknown) => live && setChanges({ error: errorMessage(err) }),
    );
    return () => {
      live = false;
    };
  }, [sessionId, refreshKey, reload, onCount]);

  useEffect(() => {
    setExcluded(new Set());
    setMessage("");
    setFailure(null);
    setDone(null);
    setPage(null);
    setWorking(null);
  }, [sessionId]);

  /** Runs one git action at a time, and says under the box how it went. */
  const act = useCallback(
    async (kind: Working, action: (id: string) => Promise<string | null>) => {
      if (!sessionId) return;
      setWorking(kind);
      setFailure(null);
      setDone(null);
      try {
        setDone(await action(sessionId));
      } catch (err) {
        setFailure(errorMessage(err));
      } finally {
        setWorking(null);
        setReload((n) => n + 1);
      }
    },
    [sessionId],
  );

  if (!sessionId) return <div className="panel-empty">{t("changes.noSession")}</div>;

  const list = Array.isArray(changes) ? changes : [];
  const chosen = list.filter((change) => !excluded.has(change.path));
  const showList = !compact || selected === null;
  const showDiff = !compact || selected !== null;
  const held = busy || working !== null;
  const paths = () => (chosen.length === list.length ? null : chosen.map((change) => change.path));

  const commit = () =>
    act("commit", async (id) => {
      const next = await neobot.commitChanges(id, message, paths());
      onRepo(next);
      setMessage("");
      setExcluded(new Set());
      return t("changes.committed", { head: next.head });
    });
  const suggest = () =>
    act("suggest", async (id) => {
      setMessage(await neobot.suggestCommitMessage(id, paths()));
      return null;
    });
  const push = () =>
    act("push", async (id) => {
      const pushed = await neobot.pushBranch(id);
      onRepo(pushed.repo);
      setPage(pushed.page);
      return t("changes.pushed", { remote: pushed.repo.upstream ?? pushed.repo.remote ?? "" });
    });
  const switchTo = (branch: string, create: boolean) =>
    act("branch", async (id) => {
      onRepo(await neobot.switchBranch(id, branch, create));
      setPage(null);
      return null;
    });

  const canPush = repo !== null && repo.remote !== null && repo.branch !== null && repo.head !== "" && (repo.ahead > 0 || repo.upstream === null);
  return (
    <div className={`split ${compact ? "compact" : ""}`} style={compact ? undefined : splitStyle(listWidth)}>
      {showList && (
        <div className="tree">
          {!compact && <SplitHandle width={listWidth} onWidth={setListWidth} />}
          <div className="pane-toolbar">
            <span className="pane-title">{t("panel.changes")}</span>
            {list.length > 0 && <span className="count-badge">{list.length}</span>}
            <span className="spacer" />
            {repo && <BranchMenu repo={repo} disabled={held} onSwitch={switchTo} />}
            <button type="button" className="icon-button small" onClick={() => setReload((n) => n + 1)} title={t("files.refresh")} aria-label={t("files.refresh")}>
              <RefreshCw size={14} />
            </button>
          </div>
          <div className="tree-body">
            {changes === null && (
              <div className="tree-note">
                <LoaderCircle size={13} className="spin" />
              </div>
            )}
            {changes && !Array.isArray(changes) && <div className="tree-note error">{changes.error}</div>}
            {Array.isArray(changes) && changes.length === 0 && (
              <div className="tree-note">
                <p>{t("changes.empty")}</p>
                <p className="faint">{t("changes.hint")}</p>
              </div>
            )}
            {list.map((change) => {
              const slash = change.path.lastIndexOf("/");
              return (
                <div key={change.path} className="change-item">
                  {repo && (
                    <input
                      type="checkbox"
                      className="change-check"
                      checked={!excluded.has(change.path)}
                      aria-label={t("changes.include", { path: change.path })}
                      title={t("changes.include", { path: change.path })}
                      onChange={(e) => {
                        const next = new Set(excluded);
                        if (e.target.checked) next.delete(change.path);
                        else next.add(change.path);
                        setExcluded(next);
                      }}
                    />
                  )}
                  <button
                    type="button"
                    className={`change-row ${selected === change.path ? "selected" : ""}`}
                    onClick={() => onSelect(change.path)}
                    title={`${t(`changes.${change.status}` as MessageKey)} · ${change.path}`}
                  >
                    <span className={`change-status ${change.status}`}>{change.status[0]?.toUpperCase()}</span>
                    <span className="change-path">
                      <span className="change-name">{change.path.slice(slash + 1)}</span>
                      {slash > 0 && <span className="change-dir">{change.path.slice(0, slash)}</span>}
                    </span>
                    <span className="change-stats">
                      {change.additions > 0 && <span className="plus">+{change.additions}</span>}
                      {change.deletions > 0 && <span className="minus">−{change.deletions}</span>}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
          {repo && (list.length > 0 || canPush || page !== null || failure !== null || done !== null) && (
            <div className="commit-box">
              {list.length > 0 && (
                  <div className="commit-message">
                    <textarea
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder={t("changes.message")}
                      aria-label={t("changes.message")}
                      rows={message.includes("\n") ? 5 : 2}
                      disabled={working === "commit" || working === "suggest"}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !held && message.trim() !== "" && chosen.length > 0) commit();
                      }}
                    />
                    <button
                      type="button"
                      className="icon-button small commit-suggest"
                      onClick={suggest}
                      disabled={held || chosen.length === 0}
                      title={t("changes.suggest")}
                      aria-label={t("changes.suggest")}
                    >
                      {working === "suggest" ? <LoaderCircle size={14} className="spin" /> : <Sparkles size={14} />}
                    </button>
                  </div>
              )}
              <div className="commit-actions">
                {list.length > 0 && (
                  <button
                    type="button"
                    className="button primary small"
                    onClick={commit}
                    disabled={held || message.trim() === "" || chosen.length === 0}
                    title={busy ? t("changes.busy") : undefined}
                  >
                    {working === "commit" ? <LoaderCircle size={14} className="spin" /> : <GitCommitHorizontal size={14} />}
                    {t("changes.commit", { count: chosen.length })}
                  </button>
                )}
                {canPush && (
                  <button
                    type="button"
                    className="button small"
                    onClick={push}
                    disabled={working !== null}
                    title={t("changes.pushTip", { branch: repo.branch ?? "", remote: repo.remote ?? "" })}
                  >
                    {working === "push" ? <LoaderCircle size={14} className="spin" /> : <ArrowUp size={14} />}
                    {t("changes.push")}
                    {repo.ahead > 0 && <span className="count-badge">{repo.ahead}</span>}
                  </button>
                )}
                {page !== null && (
                  <button type="button" className="button small" onClick={() => void neobot.openExternal(page)} title={page}>
                    <ExternalLink size={14} />
                    {t("changes.openPR")}
                  </button>
                )}
              </div>
              {failure !== null && (
                <div className="commit-note error" role="alert">
                  {failure}
                </div>
              )}
              {failure === null && done !== null && (
                <div className="commit-note" role="status">
                  <Check size={13} />
                  {done}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {showDiff && (
        <div className="preview">
          {selected === null ? (
            <div className="panel-empty">{t("changes.select")}</div>
          ) : (
            <DiffPane sessionId={sessionId} path={selected} refreshKey={refreshKey + reload} onBack={compact ? () => onSelect(null) : undefined} />
          )}
        </div>
      )}
    </div>
  );
}

/** The branch checked out, as a button whose menu checks out another or makes a new one. */
function BranchMenu({ repo, disabled, onSwitch }: { repo: RepoState; disabled: boolean; onSwitch(branch: string, create: boolean): void }) {
  const { t } = useI18n();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const close = useCallback(() => {
    setAt(null);
    setNaming(null);
  }, []);
  const label = repo.branch ?? t("changes.detached", { head: repo.head });
  const create = () => {
    const name = (naming ?? "").trim();
    if (name === "") return;
    close();
    onSwitch(name, true);
  };
  return (
    <>
      <button
        type="button"
        className={`branch-chip ${at ? "open" : ""}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={`${t("changes.branch")}: ${label}`}
        title={`${t("changes.branch")}: ${label}${repo.upstream ? ` → ${repo.upstream}` : ""}${repo.behind > 0 ? ` · ↓${repo.behind}` : ""}`}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: box.left, y: box.bottom + 4 });
        }}
      >
        <GitBranch size={13} />
        <span className="branch-name">{label}</span>
        <ChevronDown size={12} />
      </button>
      {at && (
        <Popover at={at} onClose={close} label={t("changes.branch")} className="branch-popover">
          <div className="branch-list">
            {repo.branches.map((branch) => (
              <button
                key={branch}
                type="button"
                role="menuitemradio"
                aria-checked={branch === repo.branch}
                className="menu-item"
                disabled={disabled}
                onClick={() => {
                  close();
                  if (branch !== repo.branch) onSwitch(branch, false);
                }}
              >
                <span className="menu-item-text">
                  <span className="menu-item-label">{branch}</span>
                </span>
                <span className="menu-check">{branch === repo.branch && <Check size={15} />}</span>
              </button>
            ))}
          </div>
          <div className="menu-footer">
            {naming === null ? (
              <button type="button" role="menuitem" className="menu-item menu-link" disabled={disabled} onClick={() => setNaming("")}>
                <Plus size={15} />
                {t("changes.newBranch")}
              </button>
            ) : (
              <form
                className="branch-new"
                onSubmit={(e) => {
                  e.preventDefault();
                  create();
                }}
              >
                <input
                  autoFocus
                  value={naming}
                  onChange={(e) => setNaming(e.target.value)}
                  placeholder={t("changes.branchName")}
                  aria-label={t("changes.branchName")}
                  spellCheck={false}
                />
                <button type="submit" className="button primary small" disabled={naming.trim() === ""}>
                  {t("changes.createBranch")}
                </button>
              </form>
            )}
            {disabled && <p className="menu-note">{t("changes.busy")}</p>}
          </div>
        </Popover>
      )}
    </>
  );
}

function DiffPane({ sessionId, path, refreshKey, onBack }: { sessionId: string; path: string; refreshKey: number; onBack?: () => void }) {
  const { t } = useI18n();
  const panel = usePanel();
  const [diff, setDiff] = useState<FileDiff | { error: string } | null>(null);

  useEffect(() => {
    let live = true;
    neobot.getFileDiff(sessionId, path).then(
      (d) => live && setDiff(d),
      (err: unknown) => live && setDiff({ error: errorMessage(err) }),
    );
    return () => {
      live = false;
    };
  }, [sessionId, path, refreshKey]);

  return (
    <div className="file-preview">
      <div className="pane-toolbar">
        {onBack && (
          <button type="button" className="icon-button small" onClick={onBack} aria-label={t("panel.changes")}>
            <ChevronLeft size={15} />
          </button>
        )}
        <span className="pane-title mono" title={path}>
          {path}
        </span>
        {diff && "hunks" in diff && (
          <span className="pane-meta">
            <span className="plus">+{diff.additions}</span> <span className="minus">−{diff.deletions}</span>
          </span>
        )}
        <span className="spacer" />
        {diff && "status" in diff && diff.status !== "deleted" && (
          <button type="button" className="icon-button small" onClick={() => panel.openFile(path)} title={t("changes.openFile")} aria-label={t("changes.openFile")}>
            <FileSearch size={14} />
          </button>
        )}
      </div>
      <div className="file-body">
        {diff === null && (
          <div className="panel-empty">
            <LoaderCircle size={16} className="spin" />
          </div>
        )}
        {diff && "error" in diff && <div className="panel-empty error">{diff.error}</div>}
        {diff && "hunks" in diff && <DiffView diff={diff} />}
      </div>
    </div>
  );
}

export function DiffView({ diff }: { diff: FileDiff }) {
  const { t } = useI18n();
  if (diff.binary) return <div className="panel-empty">{t("changes.binary")}</div>;
  if (diff.tooLarge) return <div className="panel-empty">{t("changes.tooLarge")}</div>;
  if (diff.hunks.length === 0) return <div className="panel-empty">{t("changes.none")}</div>;
  return (
    <div className="diff">
      {diff.hunks.map((hunk) => {
        let oldLine = hunk.oldStart;
        let newLine = hunk.newStart;
        return (
          <div key={`${hunk.oldStart}:${hunk.newStart}`} className="diff-hunk">
            <div className="diff-hunk-head">
              @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
            </div>
            {hunk.lines.map((line, i) => {
              const sign = line[0] ?? " ";
              const kind = sign === "+" ? "add" : sign === "-" ? "del" : "ctx";
              const oldNo = kind === "add" ? "" : oldLine++;
              const newNo = kind === "del" ? "" : newLine++;
              return (
                <div key={`${i}`} className={`diff-line ${kind}`}>
                  <span className="diff-no">{oldNo}</span>
                  <span className="diff-no">{newNo}</span>
                  <span className="diff-sign">{kind === "ctx" ? " " : sign}</span>
                  <span className="diff-text">{line.slice(1)}</span>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
