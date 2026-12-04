import type { FileEntry, FilePreview } from "@neobot/protocol";
import type { WebviewTag } from "electron";
import { ChevronRight, File, FileCode, FileImage, FileText, Folder, FolderOpen, Globe, LoaderCircle, PanelRight } from "lucide-react";
import { type CSSProperties, Fragment, useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BROWSER_PARTITION } from "../../../shared/ipc";
import { languageForPath } from "../highlight";
import { useI18n } from "../i18n";
import { neobot } from "../neobot";
import { ancestorsOf, formatBytes, usePanel } from "../panel";
import { errorMessage } from "../state";
import { CodeView } from "./CodeView";
import { OpenWith } from "./OpenWith";
import { listWidthCSS, SplitHandle, useListWidth } from "./SplitHandle";

interface FilesViewProps {
  workspace: string | null;
  selected: string | null;
  onSelect(path: string | null): void;
  refreshKey: number;
  compact: boolean;
}

type Listing = FileEntry[] | "loading" | { error: string };

type Notice = { text: string; tone: "info" | "error" };

type Loaded = FilePreview | { error: string };

const TREE_KEY = "neobot.files.tree";

function useTreeOpen(): [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(TREE_KEY) !== "hidden";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(TREE_KEY, open ? "shown" : "hidden");
    } catch {
      // A convenience only; the tree is shown again next time.
    }
  }, [open]);
  return [open, setOpen];
}

/** The file at `path`, read again whenever `reload` changes; null while a different file is loading. */
function useFilePreview(workspace: string | null, path: string | null, reload: number): Loaded | null {
  const [loaded, setLoaded] = useState<{ key: string; result: Loaded } | null>(null);
  const key = workspace && path !== null ? `${workspace}\0${path}` : null;
  useEffect(() => {
    if (!workspace || path === null || key === null) return;
    let live = true;
    neobot.readWorkspaceFile(workspace, path).then(
      (result) => live && setLoaded({ key, result }),
      (err: unknown) => live && setLoaded({ key, result: { error: errorMessage(err) } }),
    );
    return () => {
      live = false;
    };
  }, [workspace, path, key, reload]);
  return loaded && loaded.key === key ? loaded.result : null;
}

/**
 * A file preview under one toolbar, with the folder tree on its right. On a wide panel the tree
 * slides aside when hidden; on a narrow one it slides over the file and away once one is picked.
 */
export function FilesView({ workspace, selected, onSelect, refreshKey, compact }: FilesViewProps) {
  const [listWidth, setListWidth] = useListWidth("neobot.files.listWidth");
  const [treeOpen, setTreeOpen] = useTreeOpen();
  const [drawerOpen, setDrawerOpen] = useState(selected === null);
  const { t } = useI18n();
  const [listings, setListings] = useState<Record<string, Listing>>({});
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""]));
  const [revealed, setRevealed] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [focused, setFocused] = useState(0);
  const [source, setSource] = useState(false);
  const reload = refreshKey + focused;
  const preview = useFilePreview(workspace, selected, reload);

  const load = useCallback(
    (dir: string) => {
      if (!workspace) return;
      setListings((all) => (all[dir] ? all : { ...all, [dir]: "loading" }));
      neobot.listDirectory(workspace, dir).then(
        (entries) => setListings((all) => ({ ...all, [dir]: entries })),
        (err: unknown) => setListings((all) => ({ ...all, [dir]: { error: errorMessage(err) } })),
      );
    },
    [workspace],
  );

  useEffect(() => {
    setListings({});
    setExpanded(new Set([""]));
  }, [workspace]);

  // Files change outside NeoBot too, most often while the user is in another app.
  useEffect(() => {
    const onFocus = () => setFocused((n) => n + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  // Reload every open folder when files may have changed; `reload` is the trigger.
  useEffect(() => {
    for (const dir of expanded) load(dir);
  }, [reload, load]);

  const expandTo = useCallback(
    (dirs: string[]) => {
      if (dirs.length === 0) return;
      setExpanded((prev) => (dirs.every((d) => prev.has(d)) ? prev : new Set([...prev, ...dirs])));
      for (const dir of dirs) load(dir);
    },
    [load],
  );

  useEffect(() => {
    if (selected) expandTo(ancestorsOf(selected));
    setDrawerOpen(selected === null);
  }, [selected, expandTo]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const showError = useCallback((text: string) => setNotice({ text, tone: "error" }), []);
  const showInfo = useCallback((text: string) => setNotice({ text, tone: "info" }), []);

  if (!workspace) return <div className="panel-empty">{t("files.noFolder")}</div>;

  const treeShown = compact ? drawerOpen : treeOpen;
  const showTree = (shown: boolean) => (compact ? setDrawerOpen(shown) : setTreeOpen(shown));

  function toggle(dir: string) {
    const next = new Set(expanded);
    if (next.has(dir)) next.delete(dir);
    else {
      next.add(dir);
      load(dir);
    }
    setExpanded(next);
  }

  function revealFolder(dir: string) {
    expandTo(dir === "" ? [] : [...ancestorsOf(dir), dir]);
    setRevealed(dir);
    showTree(true);
  }

  const ext = selected?.split(".").at(-1)?.toLowerCase() ?? "";
  const isMarkdown = ext === "md" || ext === "markdown";
  const isHTML = ext === "html" || ext === "htm";
  const text = preview && "kind" in preview && preview.kind === "text" ? preview.content : null;
  const lines = text === null ? null : text.split("\n").length;
  const treeLabel = treeShown ? t("files.hideTree") : t("files.showTree");

  return (
    <div className="files-view">
      <div className="pane-toolbar files-toolbar">
        {selected === null ? (
          <span className="pane-title muted" title={workspace}>
            {workspace.split(/[\\/]/).filter(Boolean).at(-1)}
          </span>
        ) : (
          <>
            <Breadcrumbs workspace={workspace} path={selected} onFolder={revealFolder} />
            {preview && "size" in preview && (
              <span className="pane-meta">
                {lines !== null ? `${t("files.lines", { count: lines })} · ` : ""}
                {formatBytes(preview.size)}
              </span>
            )}
          </>
        )}
        <span className="spacer" />
        {selected !== null && (isMarkdown || isHTML) && text !== null && (
          <div className="segmented tiny">
            <button type="button" className={!source ? "selected" : ""} onClick={() => setSource(false)}>
              {t("files.rendered")}
            </button>
            <button type="button" className={source ? "selected" : ""} onClick={() => setSource(true)}>
              {t("files.source")}
            </button>
          </div>
        )}
        {selected !== null && isHTML && <BrowserButton workspace={workspace} path={selected} onError={showError} />}
        {selected !== null && <OpenWith workspace={workspace} path={selected} onError={showError} onNotice={showInfo} />}
        <button
          type="button"
          className={`icon-button small ${treeShown ? "active" : ""}`}
          onClick={() => showTree(!treeShown)}
          aria-pressed={treeShown}
          title={treeLabel}
          aria-label={treeLabel}
        >
          <PanelRight size={15} />
        </button>
      </div>
      <div className={`files-split ${compact ? "compact" : ""} ${selected === null ? "empty" : ""}`}>
        <div className="files-preview">
          {selected === null ? (
            <div className="panel-empty">
              {t("files.select")}
              {!treeShown && (
                <button type="button" className="link-button" onClick={() => showTree(true)}>
                  {t("files.showTree")}
                </button>
              )}
            </div>
          ) : (
            <FileContent workspace={workspace} path={selected} preview={preview} source={source} isMarkdown={isMarkdown} isHTML={isHTML} />
          )}
        </div>
        {compact && <div className={`files-scrim ${treeShown && selected !== null ? "shown" : ""}`} onClick={() => setDrawerOpen(false)} />}
        <div
          className={`files-tree ${treeShown ? "" : "closed"}`}
          style={compact ? undefined : ({ "--tree-width": listWidthCSS(listWidth) } as CSSProperties)}
          inert={!treeShown}
        >
          {!compact && <SplitHandle width={listWidth} onWidth={setListWidth} side="end" />}
          <div className="tree-body" role="tree">
            <TreeLevel
              dir=""
              depth={0}
              listings={listings}
              expanded={expanded}
              selected={selected}
              revealed={revealed}
              onToggle={toggle}
              onSelect={onSelect}
            />
          </div>
        </div>
      </div>
      {notice && (
        <div className={`toast ${notice.tone}`} role="status">
          {notice.text}
        </div>
      )}
    </div>
  );
}

interface TreeLevelProps {
  dir: string;
  depth: number;
  listings: Record<string, Listing>;
  expanded: Set<string>;
  selected: string | null;
  /** A folder picked from the path above the preview, to be scrolled to. */
  revealed: string | null;
  onToggle(dir: string): void;
  onSelect(path: string): void;
}

const scrollToRow = (row: HTMLElement | null) => row?.scrollIntoView({ block: "nearest" });

function TreeLevel({ dir, depth, listings, expanded, selected, revealed, onToggle, onSelect }: TreeLevelProps) {
  const { t } = useI18n();
  const listing = listings[dir];
  if (!listing || listing === "loading") {
    return (
      <div className="tree-note" style={{ paddingLeft: 12 + depth * 14 }}>
        <LoaderCircle size={13} className="spin" />
      </div>
    );
  }
  if (!Array.isArray(listing)) {
    return (
      <div className="tree-note error" style={{ paddingLeft: 12 + depth * 14 }}>
        {listing.error}
      </div>
    );
  }
  if (listing.length === 0 && depth === 0) return <div className="tree-note">{t("files.empty")}</div>;
  return (
    <>
      {listing.map((entry) => {
        const open = expanded.has(entry.path);
        const Icon = entry.kind === "directory" ? (open ? FolderOpen : Folder) : iconFor(entry.name);
        return (
          <div key={entry.path} role="treeitem" aria-expanded={entry.kind === "directory" ? open : undefined}>
            <button
              type="button"
              ref={entry.path === selected || entry.path === revealed ? scrollToRow : undefined}
              className={`tree-row ${selected === entry.path ? "selected" : ""}`}
              style={{ paddingLeft: 8 + depth * 14 }}
              onClick={() => (entry.kind === "directory" ? onToggle(entry.path) : onSelect(entry.path))}
              title={entry.path}
            >
              <span className="tree-caret">
                {entry.kind === "directory" && <ChevronRight size={13} className={open ? "rotated" : ""} />}
              </span>
              <Icon size={15} className={`tree-icon ${entry.kind}`} />
              <span className="tree-name">{entry.name}</span>
            </button>
            {entry.kind === "directory" && open && (
              <TreeLevel
                dir={entry.path}
                depth={depth + 1}
                listings={listings}
                expanded={expanded}
                selected={selected}
                revealed={revealed}
                onToggle={onToggle}
                onSelect={onSelect}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function iconFor(name: string) {
  const ext = name.split(".").at(-1)?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "ico", "bmp"].includes(ext)) return FileImage;
  if (["md", "txt", "rst"].includes(ext)) return FileText;
  if (languageForPath(name)) return FileCode;
  return File;
}

function BrowserButton({ workspace, path, onError }: { workspace: string; path: string; onError(message: string): void }) {
  const { t } = useI18n();
  const panel = usePanel();
  return (
    <button
      type="button"
      className="icon-button small"
      title={t("files.previewHTML")}
      aria-label={t("files.previewHTML")}
      onClick={() => void neobot.fileURL(workspace, path).then(panel.openURL, (err: unknown) => onError(errorMessage(err)))}
    >
      <Globe size={14} />
    </button>
  );
}

function FileContent(props: { workspace: string; path: string; preview: Loaded | null; source: boolean; isMarkdown: boolean; isHTML: boolean }) {
  const { workspace, path, preview, source, isMarkdown, isHTML } = props;
  const { t } = useI18n();
  return (
    <div className="file-body">
      {preview === null && (
        <div className="panel-empty">
          <LoaderCircle size={16} className="spin" />
        </div>
      )}
      {preview && "error" in preview && <div className="panel-empty error">{t("files.error", { detail: preview.error })}</div>}
      {preview && "kind" in preview && preview.kind === "text" &&
        (isMarkdown && !source ? (
          <div className="markdown reading file-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.content}</ReactMarkdown>
          </div>
        ) : isHTML && !source ? (
          <PagePreview key={path} workspace={workspace} path={path} content={preview.content} />
        ) : (
          <CodeView code={preview.content} language={languageForPath(path)} />
        ))}
      {preview && "kind" in preview && preview.kind === "image" && (
        <div className="image-preview">
          <img src={preview.dataUrl} alt={path} />
        </div>
      )}
      {preview && "kind" in preview && preview.kind === "binary" && <div className="panel-empty">{t("files.binary")}</div>}
      {preview && "kind" in preview && preview.kind === "too_large" && (
        <div className="panel-empty">{t("files.tooLarge", { size: formatBytes(preview.size) })}</div>
      )}
    </div>
  );
}

/** Shown in full up to this many folders; deeper paths start with "…". */
const CRUMB_FOLDERS = 3;

/** Where the file is, each folder a button that shows it in the tree. */
function Breadcrumbs({ workspace, path, onFolder }: { workspace: string; path: string; onFolder(dir: string): void }) {
  const { t } = useI18n();
  if (path.startsWith("/")) {
    return (
      <span className="pane-title mono" title={path}>
        {path}
      </span>
    );
  }
  const parts = path.split("/");
  const name = parts.at(-1) ?? path;
  const folders = parts.slice(0, -1).map((part, i) => ({ name: part, dir: parts.slice(0, i + 1).join("/") }));
  const hidden = folders.length > CRUMB_FOLDERS;
  const shown = hidden ? folders.slice(-CRUMB_FOLDERS) : [{ name: workspace.split(/[\\/]/).filter(Boolean).at(-1) ?? workspace, dir: "" }, ...folders];
  return (
    <nav className="crumbs" aria-label={t("files.location")} title={path}>
      {hidden && (
        <>
          <button type="button" className="crumb more" onClick={() => onFolder(folders[folders.length - CRUMB_FOLDERS - 1]?.dir ?? "")}>
            …
          </button>
          <span className="crumb-sep">/</span>
        </>
      )}
      {shown.map((folder) => (
        <Fragment key={folder.dir}>
          <button type="button" className="crumb" onClick={() => onFolder(folder.dir)}>
            {folder.name}
          </button>
          <span className="crumb-sep">/</span>
        </Fragment>
      ))}
      <span className="crumb current">{name}</span>
    </nav>
  );
}

/**
 * An HTML file as a browser shows it, with its scripts, styles and images, in the same locked-down
 * <webview> as the browser tab. It reloads when the file's content changes.
 */
function PagePreview({ workspace, path, content }: { workspace: string; path: string; content: string }) {
  const view = useRef<WebviewTag | null>(null);
  const ready = useRef(false);
  const shown = useRef(content);
  const [url, setURL] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    neobot.fileURL(workspace, path).then(
      (u) => live && setURL(u),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [workspace, path]);

  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const onReady = () => {
      ready.current = true;
    };
    el.addEventListener("dom-ready", onReady);
    return () => {
      el.removeEventListener("dom-ready", onReady);
    };
  }, [url]);

  useEffect(() => {
    if (content === shown.current) return;
    shown.current = content;
    if (ready.current) view.current?.reload();
  }, [content]);

  if (!url) {
    return (
      <div className="panel-empty">
        <LoaderCircle size={16} className="spin" />
      </div>
    );
  }
  return (
    <div className="page-preview">
      <webview ref={view as never} className="webview" src={url} partition={BROWSER_PARTITION} />
    </div>
  );
}
