import {
  ArrowDown,
  Bot,
  Check,
  ChevronRight,
  CircleAlert,
  Copy,
  FilePen,
  FileSearch,
  FileText,
  FoldVertical,
  GitCompareArrows,
  Globe,
  ListChecks,
  Info,
  LoaderCircle,
  MousePointerClick,
  Pencil,
  Search,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { type ComponentProps, memo, type ReactNode, useEffect, useRef, useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { highlight } from "../highlight";
import { type I18n, type MessageKey, useI18n } from "../i18n";
import { filePathFromHref, usePanel } from "../panel";
import { MessageAttachments, MessageText } from "./Attachments";
import { type DisplayItem, groupItems, type NoticeItem, type ToolCategory, type ToolItem, toolCategory } from "../state";

interface TranscriptProps {
  items: DisplayItem[];
  busy: boolean;
  progress: string | null;
  /** The conversation is being summarized to fit the model's context. */
  compacting: boolean;
  onOpenSettings(): void;
  /** Starts again from one of the user's messages, in a new task; absent while that cannot be done. */
  onRetryFrom?: (item: Extract<DisplayItem, { type: "user" }>) => void;
}

export function Transcript({ items, busy, progress, compacting, onOpenSettings, onRetryFrom }: TranscriptProps) {
  const { t } = useI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(true);

  useEffect(() => {
    const el = scroller.current;
    if (el && pinned) el.scrollTop = el.scrollHeight;
  });

  const blocks = groupItems(items);
  const lastBlock = blocks.at(-1);
  return (
    <div className="transcript-wrap">
      <div
        className="transcript"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          setPinned(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
        }}
      >
        <div className="transcript-inner">
          {blocks.map((block, i) => {
            if (block.kind === "tools") {
              return <ToolGroup key={`tools-${block.index}`} tools={block.tools} live={busy && block === lastBlock} />;
            }
            const next = blocks[i + 1];
            // Copy sits under the last reply of a turn, not under every note between tool calls.
            const endsTurn = next ? next.kind === "item" && next.item.type !== "assistant" : !busy;
            return (
              <Item
                key={`${block.item.type}-${block.index}`}
                item={block.item}
                endsTurn={endsTurn}
                onOpenSettings={onOpenSettings}
                onRetryFrom={busy ? undefined : onRetryFrom}
              />
            );
          })}
          {busy && lastBlock?.kind !== "tools" && <Working progress={progress} compacting={compacting} />}
          {busy && lastBlock?.kind === "tools" && !lastBlock.tools.some((x) => x.status === "running") && (
            <Working progress={progress} compacting={compacting} />
          )}
        </div>
      </div>
      {!pinned && (
        <button
          type="button"
          className="jump-button"
          onClick={() => {
            const el = scroller.current;
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
          }}
          aria-label={t("transcript.jumpToLatest")}
          title={t("transcript.jumpToLatest")}
        >
          <ArrowDown size={16} />
        </button>
      )}
    </div>
  );
}

function Item({
  item,
  endsTurn,
  onOpenSettings,
  onRetryFrom,
}: {
  item: DisplayItem;
  endsTurn: boolean;
  onOpenSettings(): void;
  onRetryFrom?: (item: Extract<DisplayItem, { type: "user" }>) => void;
}) {
  const { t } = useI18n();
  switch (item.type) {
    case "user":
      return (
        <div className="message user">
          {item.attachments && item.attachments.length > 0 && <MessageAttachments items={item.attachments} text={item.text} />}
          {item.text !== "" && (
            <div className="bubble">
              <MessageText text={item.text} items={item.attachments ?? []} />
            </div>
          )}
          {onRetryFrom && item.at !== undefined && item.text !== "" && (
            <div className="message-actions">
              <button type="button" className="icon-button small" aria-label={t("transcript.retryFrom")} title={t("transcript.retryFrom")} onClick={() => onRetryFrom(item)}>
                <Pencil size={14} />
              </button>
            </div>
          )}
        </div>
      );
    case "assistant":
      return <AssistantText text={item.text} actions={endsTurn} />;
    case "notice":
      return <Notice item={item} onOpenSettings={onOpenSettings} />;
    case "compaction":
      return <Compaction summary={item.summary} />;
    case "plan":
      return <Plan text={item.text} />;
    case "tool":
      return null;
  }
}

function Plan({ text }: { text: string }) {
  const { t } = useI18n();
  return (
    <div className="plan-card">
      <div className="plan-head">
        <ListChecks size={14} />
        <span>{t("transcript.plan")}</span>
      </div>
      <AssistantText text={text} actions={false} />
    </div>
  );
}

/** Marks where the model stopped seeing the rows above and went on from a summary of them. */
function Compaction({ summary }: { summary: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div className="compaction">
      <button type="button" className="compaction-line" aria-expanded={open} onClick={() => setOpen(!open)} title={t("transcript.compactedHint")}>
        <FoldVertical size={13} />
        <span>{t("transcript.compacted")}</span>
        <ChevronRight size={13} className="compaction-caret" />
      </button>
      {open && (
        <div className="compaction-summary">
          <p className="compaction-note">{t("transcript.compactedHint")}</p>
          {summary}
        </div>
      )}
    </div>
  );
}

function Notice({ item, onOpenSettings }: { item: NoticeItem; onOpenSettings(): void }) {
  const { t } = useI18n();
  if (item.tone === "info") {
    return (
      <div className="notice" role="status">
        <Info size={14} />
        <span>{t(item.key, item.params)}</span>
      </div>
    );
  }
  return (
    <div className="error-card" role="alert">
      <CircleAlert size={16} className="error-icon" />
      <div className="error-body">
        <div className="error-title">{t(item.key, item.params)}</div>
        {item.detail && <div className="error-detail">{item.detail}</div>}
      </div>
      {item.settingsAction && (
        <button type="button" className="button small" onClick={onOpenSettings}>
          {t("error.openSettings")}
        </button>
      )}
    </div>
  );
}

const AssistantText = memo(function AssistantText({ text, actions }: { text: string; actions: boolean }) {
  const panel = usePanel();
  return (
    <div className="message assistant">
      <div className="markdown reading">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          // react-markdown blanks file: URLs by default; the link renderer below turns them into file buttons.
          urlTransform={(url) => (/^file:/i.test(url) ? url : defaultUrlTransform(url))}
          components={{
            // Web links open in the side panel's browser; models also link to files they changed
            // (`[NOTES.md](NOTES.md)`), which open in the file viewer.
            a: ({ node: _node, href, children, ...props }) => {
              if (href && /^https?:/i.test(href)) {
                return (
                  <a
                    {...props}
                    href={href}
                    onClick={(e) => {
                      e.preventDefault();
                      panel.openURL(href);
                    }}
                  >
                    {children}
                  </a>
                );
              }
              const file = href ? filePathFromHref(href) : null;
              if (file) {
                return (
                  <button type="button" className="file-link" onClick={() => panel.openFile(file)} title={file}>
                    <code>{children}</code>
                  </button>
                );
              }
              return <code title={href}>{children}</code>;
            },
            pre: ({ node: _node, children, ...props }) => <CodeBlock {...props}>{children}</CodeBlock>,
            code: ({ node: _node, className, children, ...props }) => {
              const language = /language-([\w+-]+)/.exec(className ?? "")?.[1] ?? null;
              const html = language ? highlight(String(children).replace(/\n$/, ""), language) : null;
              return html === null ? (
                <code className={className} {...props}>
                  {children}
                </code>
              ) : (
                <code className={`${className ?? ""} hljs`} dangerouslySetInnerHTML={{ __html: html }} />
              );
            },
          }}
        >
          {text}
        </ReactMarkdown>
      </div>
      {actions && (
        <div className="message-actions">
          <CopyButton text={text} />
        </div>
      )}
    </div>
  );
});

function CodeBlock({ children, ...props }: ComponentProps<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const [lang, setLang] = useState("");
  useEffect(() => {
    const cls = ref.current?.querySelector("code")?.className ?? "";
    setLang(cls.match(/language-([\w+-]+)/)?.[1] ?? "");
  }, []);
  return (
    <div className="code-block">
      <div className="code-head">
        <span>{lang}</span>
        <CopyButton getText={() => ref.current?.innerText ?? ""} />
      </div>
      <pre ref={ref} {...props}>
        {children}
      </pre>
    </div>
  );
}

function CopyButton({ text, getText }: { text?: string; getText?: () => string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className="icon-button small"
      onClick={() => {
        void navigator.clipboard.writeText(text ?? getText?.() ?? "").then(() => setCopied(true));
      }}
      aria-label={copied ? t("common.copied") : t("common.copy")}
      title={copied ? t("common.copied") : t("common.copy")}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
  );
}

const CATEGORY_ICONS: Record<ToolCategory, typeof Terminal> = {
  read: FileText,
  edit: FilePen,
  exec: Terminal,
  search: Search,
  browser: Globe,
  computer: MousePointerClick,
  web: Globe,
  agent: Bot,
  other: Wrench,
};

export function toolLabel(i18n: I18n, tool: ToolItem, running: boolean): string {
  const known = ["bash", "read_file", "write_file", "edit_file", "glob", "grep", "skill", "connector_add", "connector_list", "computer_apps", "web_fetch", "web_search", "bash_output", "bash_stop", "agent"].includes(tool.name);
  const viaConnector = tool.name.startsWith("mcp__") || tool.name === "connector_call";
  // The host's summary of a browser or computer action already reads as a sentence fragment: "click e12 on example.com".
  const acts = tool.name.startsWith("browser_") ? "tool.browser" : tool.name === "computer" ? "tool.computer" : null;
  const base = known ? `tool.${tool.name}` : viaConnector ? "tool.connector" : (acts ?? "tool.other");
  const key = (running ? `${base}.running` : base) as MessageKey;
  return i18n.t(key, { target: acts ? tool.summary : tool.target || tool.summary, name: tool.name });
}

function groupSummary(i18n: I18n, tools: ToolItem[]): string {
  const counts = new Map<ToolCategory, number>();
  for (const tool of tools) counts.set(toolCategory(tool.name), (counts.get(toolCategory(tool.name)) ?? 0) + 1);
  const parts = (["agent", "read", "search", "web", "edit", "exec", "browser", "computer", "other"] as ToolCategory[])
    .filter((c) => counts.has(c))
    .map((c) => i18n.tn(`group.${c}`, counts.get(c) ?? 0));
  const failed = tools.filter((x) => x.status === "error").length;
  if (failed > 0) parts.push(i18n.tn("group.failed", failed));
  const text = parts.join(i18n.t("group.separator"));
  return i18n.locale === "en" ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** Consecutive tool calls fold into one line, the way a person would summarise them. */
function ToolGroup({ tools, live }: { tools: ToolItem[]; live: boolean }) {
  const i18n = useI18n();
  const [open, setOpen] = useState(false);
  const running = tools.find((x) => x.status === "running");
  const failed = tools.some((x) => x.status === "error");
  const single = tools.length === 1 ? tools[0] : undefined;

  let headline: ReactNode;
  if (live && running) headline = <span className="shimmer">{toolLabel(i18n, running, true)}</span>;
  else if (single) headline = toolLabel(i18n, single, false);
  else headline = groupSummary(i18n, tools);

  const HeadIcon = CATEGORY_ICONS[toolCategory((running ?? single ?? tools.at(-1))?.name ?? "")];
  return (
    <div className={`tool-group ${open ? "open" : ""} ${failed ? "has-error" : ""}`}>
      <div className="tool-group-line">
        <button type="button" className="tool-group-head" onClick={() => setOpen(!open)} aria-expanded={open}>
          <HeadIcon size={15} className="tool-group-icon" />
          <span className="tool-group-text">{headline}</span>
          {failed && !running && <X size={14} className="tool-failed-mark" />}
          <ChevronRight size={14} className="tool-group-caret" />
        </button>
        {single && <ToolActions tool={single} />}
      </div>
      {open && single && <ToolOutput tool={single} />}
      {open && !single && (
        <div className="tool-list">
          {tools.map((tool) => (
            <ToolRow key={tool.id} tool={tool} />
          ))}
        </div>
      )}
    </div>
  );
}

function ToolRow({ tool }: { tool: ToolItem }) {
  const i18n = useI18n();
  const [open, setOpen] = useState(tool.status === "error");
  const Icon = CATEGORY_ICONS[toolCategory(tool.name)];
  const hasPreview = tool.preview.trim() !== "";
  return (
    <div className={`tool-row ${tool.status}`}>
      <div className="tool-row-line">
        <button
          type="button"
          className="tool-row-head"
          onClick={() => hasPreview && setOpen(!open)}
          disabled={!hasPreview}
          aria-expanded={hasPreview ? open : undefined}
        >
          <Icon size={14} className="tool-row-icon" />
          <span className="tool-row-text">{toolLabel(i18n, tool, tool.status === "running")}</span>
          <span className="tool-row-status">
            {tool.status === "running" && <LoaderCircle size={13} className="spin" />}
            {tool.status === "error" && <X size={13} />}
          </span>
        </button>
        <ToolActions tool={tool} />
      </div>
      {tool.name === "agent" && tool.status === "running" && hasPreview && <div className="tool-row-progress">{tool.preview}</div>}
      {open && hasPreview && tool.status !== "running" && <ToolOutput tool={tool} />}
    </div>
  );
}

/** Shortcuts from a file tool's row to the file, or to what it changed. */
function ToolActions({ tool }: { tool: ToolItem }) {
  const { t } = useI18n();
  const panel = usePanel();
  const isFileTool = ["read_file", "write_file", "edit_file"].includes(tool.name);
  if (!isFileTool || tool.status === "running" || !tool.target || tool.target.startsWith("/")) return null;
  const changed = tool.name !== "read_file" && tool.status === "done";
  return (
    <span className="tool-actions">
      <button type="button" className="icon-button tiny" onClick={() => panel.openFile(tool.target)} title={t("tool.openFile")} aria-label={t("tool.openFile")}>
        <FileSearch size={13} />
      </button>
      {changed && (
        <button
          type="button"
          className="icon-button tiny"
          onClick={() => panel.openDiff(tool.target)}
          title={t("tool.viewChanges")}
          aria-label={t("tool.viewChanges")}
        >
          <GitCompareArrows size={13} />
        </button>
      )}
    </span>
  );
}

function ToolOutput({ tool }: { tool: ToolItem }) {
  const text = tool.preview.trim();
  return text === "" ? null : <pre className={`tool-output ${tool.status}`}>{text}</pre>;
}

function Working({ progress, compacting }: { progress: string | null; compacting: boolean }) {
  const { t } = useI18n();
  const line = compacting ? undefined : progress?.trim().split("\n").filter(Boolean).at(-1);
  return (
    <div className="working" role="status">
      <span className="pulse-dot" />
      <span className="shimmer">
        {t(compacting ? "transcript.compacting" : progress === null ? "transcript.working" : "transcript.thinking")}
      </span>
      {line && <span className="working-detail">{line.length > 140 ? `${line.slice(0, 140)}…` : line}</span>}
    </div>
  );
}
