import type { CommandInfo, Effort, MessageAttachment, MessageExtras, PermissionMode, Spending } from "@neobot/protocol";
import { ArrowUp, AtSign, ChevronDown, Folder, FolderOpen, FolderPlus, GitBranch, Paperclip, ShieldCheck, Square, X } from "lucide-react";
import { type ClipboardEvent, type KeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { draftFromFile, filesOf } from "../attach";
import { type Draft, MAX_ATTACHMENTS, type Mention, toExtras } from "../composer";
import { boxText, insertChip, insertText, mentionsIn, needsSpaceBeforeCaret, replaceText, selectedText, type Typing, typingAt } from "../editor";
import { type MessageKey, useI18n } from "../i18n";
import { neobot } from "../neobot";
import { PERMISSION_MODES } from "../options";
import { folderName } from "../state";
import { AttachmentIcon } from "./Attachments";
import { ContextMeter } from "./ContextMeter";
import { Menu, type MenuOption } from "./Menu";
import { ModelMenu, type ModelPicker } from "./ModelMenu";

/** Where a new task in a git repository works: in the project's folder, or in a worktree made for it. */
export interface WorktreePicker {
  on: boolean;
  /** The branch checked out in the project's folder; null when none is. */
  branch: string | null;
  onChange(on: boolean): void;
}

/** What `/` does in the client itself, without a message being sent. */
export type BuiltinCommand = "compact" | "new" | "undo" | "plan" | "memory";

/** What the `/` menu offers: the client's own commands, and the user's and the project's, which are sent as messages. */
export interface SlashCommands {
  builtins: readonly BuiltinCommand[];
  custom: readonly CommandInfo[];
  onBuiltin(name: BuiltinCommand): void;
}

interface SlashOption {
  name: string;
  detail: string;
  builtin: BuiltinCommand | null;
}

/** The projects a new task can start in. */
export interface ProjectPicker {
  options: MenuOption<string>[];
  onSelect(path: string): void;
  onCreate(): void;
  onAddExisting(): void;
  onClone(): void;
}

interface ComposerProps {
  variant: "home" | "session";
  workspace: string | null;
  /** What the folder is called; its own name unless the project was renamed. */
  workspaceLabel?: string;
  /** Only a new task can change its folder. */
  projectPicker?: ProjectPicker;
  /** Only for a new task, in a project that is a git repository. */
  worktreePicker?: WorktreePicker;
  permissionMode: PermissionMode;
  onPermissionMode(mode: PermissionMode): void;
  modelLabel: string;
  /** One setting for every task, read at each turn. */
  effort: Effort;
  onEffort(effort: Effort): void;
  /** Absent while the task's model cannot be changed. */
  modelPicker?: ModelPicker;
  /** How full the model's context is; `onCompact` is absent while there is nothing to summarize. */
  context?: { tokens: number; window: number; spending?: Spending; onCompact?: () => void };
  busy: boolean;
  /** A message sent while busy waits for the agent instead of being refused. */
  queues?: boolean;
  disabled?: boolean;
  /** Shown when the box holds only `/` and the start of a name. */
  slash?: SlashCommands;
  /** Text to put in the box, e.g. from a suggestion; a new nonce replaces the current text. */
  seed?: { text: string; nonce: number } | null;
  /** `shown` is how the attachments and mentions look with the message once it is sent. */
  onSend(text: string, extras: MessageExtras, shown: MessageAttachment[]): void;
  onStop(): void;
  /** Something the user should know, such as a file that could not be attached. */
  onNotice(text: string): void;
}

interface MentionOption extends Mention {
  group: "files" | "skills" | "connectors" | "plugins";
  label: string;
  detail: string;
}

/** What the @ menu offers besides files; read when the menu opens. */
interface MentionSources {
  skills: { name: string; description: string }[];
  connectors: { name: string; detail: string }[];
  plugins: { name: string; description: string }[];
}

const GROUP_LIMITS = { files: 8, skills: 5, connectors: 5, plugins: 5 } as const;

const chipIcons = new Map<MessageAttachment["kind"], string>();

/** A chip lives in the editable element's own DOM, outside React, so its icon is markup. */
function chipIcon(kind: MessageAttachment["kind"]): string {
  let icon = chipIcons.get(kind);
  if (icon === undefined) {
    icon = renderToStaticMarkup(<AttachmentIcon kind={kind} size={13} />);
    chipIcons.set(kind, icon);
  }
  return icon;
}

export function Composer(props: ComposerProps) {
  const { variant, workspace, projectPicker, worktreePicker, permissionMode, onPermissionMode, modelLabel, effort, modelPicker } = props;
  const workspaceLabel = props.workspaceLabel ?? (workspace ? folderName(workspace) : "");
  const { busy, disabled, seed, onSend, onStop, onNotice } = props;
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [typing, setTyping] = useState<Typing | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [dragging, setDragging] = useState(false);
  const [sources, setSources] = useState<MentionSources | null>(null);
  const [files, setFiles] = useState<{ query: string; entries: { path: string; kind: "file" | "directory" }[] }>({ query: "", entries: [] });
  const [picked, setPicked] = useState(0);
  /** The token the user closed the menu on with Escape; it stays closed until they start another. */
  const [dismissed, setDismissed] = useState<{ node: Text; start: number } | null>(null);
  /** The text the user closed the `/` menu on with Escape. */
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null);
  const [slashPicked, setSlashPicked] = useState(0);
  const input = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const isDismissed = typing !== null && dismissed !== null && dismissed.node === typing.node && dismissed.start === typing.start;
  const menuOpen = typing !== null && !isDismissed && !disabled;
  const query = typing?.query ?? "";

  /** Reads the box again: its DOM, not React, holds what the user wrote. */
  const sync = useCallback(() => {
    const el = input.current;
    if (!el) return;
    setText(boxText(el));
    setTyping((current) => {
      const next = typingAt(el);
      const same = current && next && current.node === next.node && current.start === next.start && current.end === next.end && current.query === next.query;
      return same || (current === null && next === null) ? current : next;
    });
  }, []);

  useEffect(() => {
    document.addEventListener("selectionchange", sync);
    return () => document.removeEventListener("selectionchange", sync);
  }, [sync]);

  // The box takes plain text and mentions only: no bold, no pasted or dropped markup.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const plainOnly = (e: InputEvent) => {
      if (e.inputType.startsWith("format")) {
        e.preventDefault();
      } else if (e.inputType === "insertFromDrop") {
        e.preventDefault();
        insertText(el, e.dataTransfer?.getData("text/plain") ?? "");
      }
    };
    el.addEventListener("beforeinput", plainOnly);
    return () => el.removeEventListener("beforeinput", plainOnly);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    let live = true;
    void Promise.all([neobot.listSkills(), neobot.listConnectors(), neobot.listPlugins()]).then(
      ([skills, connectors, plugins]) => {
        if (!live) return;
        setSources({
          skills: skills.filter((s) => s.enabled && !s.problem).map((s) => ({ name: s.name, description: s.description })),
          connectors: connectors.filter((c) => c.enabled).map((c) => ({ name: c.name, detail: c.url ?? [c.command, ...c.args].filter(Boolean).join(" ") })),
          plugins: plugins.filter((p) => p.enabled && !p.problem).map((p) => ({ name: p.name, description: p.description })),
        });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen || !workspace) return;
    let live = true;
    const timer = setTimeout(() => {
      neobot.searchFiles(workspace, query).then(
        (entries) => live && setFiles({ query, entries }),
        () => live && setFiles({ query, entries: [] }),
      );
    }, 60);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [menuOpen, query, workspace]);

  const options = useMemo<MentionOption[]>(() => {
    if (!menuOpen) return [];
    const wanted = query.toLowerCase();
    const matches = (name: string) => name.toLowerCase().includes(wanted);
    const named = (group: "skills" | "connectors" | "plugins", kind: "skill" | "connector" | "plugin", items: { name: string; detail: string }[]) =>
      items
        .filter((item) => matches(item.name))
        .slice(0, GROUP_LIMITS[group])
        .map((item): MentionOption => ({
          group,
          label: item.name,
          detail: item.detail,
          token: `@${item.name}`,
          input: { kind, name: item.name },
          shown: { kind, name: item.name },
        }));
    return [
      ...(workspace ? files.entries : []).slice(0, GROUP_LIMITS.files).map((entry): MentionOption => {
        const name = entry.path.split("/").at(-1) ?? entry.path;
        return {
          group: "files",
          label: name,
          detail: entry.path === name ? "" : entry.path.slice(0, -name.length - 1),
          token: `@${entry.path}`,
          input: { kind: "file", path: entry.path },
          shown: { kind: entry.kind === "directory" ? "folder" : "file", name, path: entry.path },
        };
      }),
      ...named("skills", "skill", (sources?.skills ?? []).map((s) => ({ name: s.name, detail: s.description }))),
      ...named("connectors", "connector", sources?.connectors ?? []),
      ...named("plugins", "plugin", (sources?.plugins ?? []).map((p) => ({ name: p.name, detail: p.description }))),
    ];
  }, [menuOpen, query, files, sources, workspace]);

  useEffect(() => setPicked(0), [query, options.length]);

  const { slash } = props;
  const slashQuery = slash && !disabled && !menuOpen && slashDismissed !== text ? (/^\/([\w-]*)$/.exec(text)?.[1]?.toLowerCase() ?? null) : null;
  const slashOptions = useMemo<SlashOption[]>(() => {
    if (slashQuery === null || !slash) return [];
    return [
      ...slash.builtins.filter((name) => name.startsWith(slashQuery)).map((name): SlashOption => ({ name, detail: t(`command.${name}` as MessageKey), builtin: name })),
      ...slash.custom
        .filter((c) => c.name.includes(slashQuery) && !slash.builtins.includes(c.name as BuiltinCommand))
        .map((c): SlashOption => ({ name: c.name, detail: [c.argumentHint, c.description].filter(Boolean).join("  ·  "), builtin: null })),
    ];
  }, [slashQuery, slash, t]);
  const slashOpen = slashQuery !== null && slashOptions.length > 0;
  useEffect(() => setSlashPicked(0), [slashQuery, slashOptions.length]);

  function clearBox() {
    input.current?.replaceChildren();
    setText("");
    setTyping(null);
  }

  function chooseSlash(option: SlashOption) {
    const el = input.current;
    if (!el || !slash) return;
    if (option.builtin) {
      clearBox();
      slash.onBuiltin(option.builtin);
    } else if (slashQuery === option.name) {
      // Its whole name is typed already: Enter sends it as it is.
      send();
    } else {
      replaceText(el, `/${option.name} `);
      sync();
    }
  }

  function choose(option: MentionOption) {
    const el = input.current;
    if (!el || !typing) return;
    insertChip(el, typing, { token: option.token, input: option.input, shown: option.shown }, chipIcon(option.shown.kind));
    sync();
  }

  const attach = useCallback(
    async (incoming: { file: File; isFolder: boolean }[]) => {
      const made: Draft[] = [];
      for (const { file, isFolder } of incoming) {
        const draft = await draftFromFile(file, isFolder).catch(() => null);
        if (draft) made.push(draft);
        else onNotice(t("composer.cannotAttach", { name: file.name || t("composer.thisItem") }));
      }
      setDrafts((current) => {
        const room = MAX_ATTACHMENTS - current.length;
        if (made.length > room) onNotice(t("composer.tooMany", { count: MAX_ATTACHMENTS }));
        return [...current, ...made.slice(0, Math.max(room, 0))];
      });
      input.current?.focus();
    },
    [onNotice, t],
  );

  // Files can be dropped anywhere in the window, not only on the box.
  useEffect(() => {
    if (disabled) return;
    let depth = 0;
    const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true;
    const enter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth++;
      setDragging(true);
    };
    const leave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const over = (e: DragEvent) => {
      if (carriesFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      void attach(filesOf(e.dataTransfer));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [attach, disabled]);

  function onPaste(e: ClipboardEvent<HTMLDivElement>) {
    e.preventDefault();
    const pasted = filesOf(e.clipboardData);
    if (pasted.length > 0) void attach(pasted);
    else insertText(e.currentTarget, e.clipboardData.getData("text/plain"));
  }

  /** A copied mention is its token, so it reads the same wherever it is pasted. */
  function onCopy(e: ClipboardEvent<HTMLDivElement>) {
    const copied = selectedText(e.currentTarget);
    if (copied === null) return;
    e.preventDefault();
    e.clipboardData.setData("text/plain", copied);
    if (e.type === "cut") document.execCommand("delete");
  }

  useEffect(() => {
    if (!busy) input.current?.focus();
  }, [busy, workspace]);

  useEffect(() => {
    const el = input.current;
    if (!seed || !el) return;
    replaceText(el, seed.text);
    sync();
  }, [seed, sync]);

  const empty = text.trim() === "" && drafts.length === 0;

  const canSend = !disabled && !empty && (!busy || props.queues === true);

  function send() {
    const el = input.current;
    if (!el || !canSend) return;
    const { extras, shown } = toExtras(drafts, mentionsIn(el));
    onSend(boxText(el), extras, shown);
    clearBox();
    setDrafts([]);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // An Enter that confirms an input-method candidate (Chinese, Japanese…) must not send.
    if (e.nativeEvent.isComposing) return;
    if (slashOpen) {
      const option = slashOptions[slashPicked];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setSlashPicked((slashPicked + (e.key === "ArrowDown" ? 1 : slashOptions.length - 1)) % slashOptions.length);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && option) {
        e.preventDefault();
        chooseSlash(option);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashDismissed(text);
        return;
      }
    }
    if (menuOpen) {
      const option = options[picked];
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (options.length > 0) setPicked((picked + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && option) {
        e.preventDefault();
        choose(option);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (typing) setDismissed({ node: typing.node, start: typing.start });
        return;
      }
    }
    if (e.key === "Enter") {
      e.preventDefault();
      // Left to the browser, Enter would start a <div> for the new line.
      if (e.shiftKey) document.execCommand("insertLineBreak");
      else send();
    } else if (e.key === "Backspace" && text === "" && drafts.length > 0) {
      setDrafts((all) => all.slice(0, -1));
    }
  }

  function startMention() {
    const el = input.current;
    if (!el) return;
    el.focus();
    setDismissed(null);
    insertText(el, needsSpaceBeforeCaret(el) ? " @" : "@");
    sync();
  }

  const placeholder =
    variant === "session"
      ? t(busy && props.queues ? "composer.placeholderBusy" : "composer.placeholderReply")
      : workspace
        ? t("composer.placeholderFolder", { folder: workspaceLabel })
        : t("composer.placeholder");

  return (
    <div className={`composer composer-${variant} ${dragging ? "dragging" : ""}`}>
      {menuOpen && (
        <div className="menu menu-above menu-start mention-menu" role="listbox" aria-label={t("composer.mention")}>
          {options.length === 0 && <div className="menu-placeholder">{query === "" ? t("mention.hint") : t("mention.empty", { query })}</div>}
          {options.map((option, index) => (
            <div key={`${option.group}:${option.token}`}>
              {options[index - 1]?.group !== option.group && <div className={`menu-section ${index > 0 ? "divided" : ""}`}>{t(`mention.${option.group}`)}</div>}
              <button
                type="button"
                role="option"
                aria-selected={index === picked}
                className={`menu-item ${index === picked ? "picked" : ""}`}
                // Keeps the caret in the box, where the token is being typed.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setPicked(index)}
                onClick={() => choose(option)}
              >
                <AttachmentIcon kind={option.shown.kind} size={15} />
                <span className="menu-item-label">{option.label}</span>
                {option.detail && <span className="mention-detail">{option.detail}</span>}
              </button>
            </div>
          ))}
        </div>
      )}
      {slashOpen && (
        <div className="menu menu-above menu-start mention-menu" role="listbox" aria-label={t("command.menu")}>
          {slashOptions.map((option, index) => (
            <div key={`${option.builtin ? "own" : "custom"}:${option.name}`}>
              {(index === 0 || (slashOptions[index - 1]?.builtin !== null && option.builtin === null)) && (
                <div className={`menu-section ${index > 0 ? "divided" : ""}`}>{t(option.builtin ? "command.own" : "command.custom")}</div>
              )}
              <button
                type="button"
                role="option"
                aria-selected={index === slashPicked}
                className={`menu-item ${index === slashPicked ? "picked" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setSlashPicked(index)}
                onClick={() => chooseSlash(option)}
              >
                <span className="menu-item-label mono">/{option.name}</span>
                {option.detail && <span className="mention-detail">{option.detail}</span>}
              </button>
            </div>
          ))}
        </div>
      )}
      {dragging && <div className="composer-drop">{t("composer.drop")}</div>}
      {drafts.length > 0 && (
        <div className="composer-attachments">
          {drafts.map((draft) => (
            <span key={draft.id} className={`attachment-chip ${draft.shown.kind}`} title={draft.shown.path ?? draft.shown.name}>
              {draft.shown.dataUrl ? <img src={draft.shown.dataUrl} alt="" /> : <AttachmentIcon kind={draft.shown.kind} size={15} />}
              <span className="attachment-name">{draft.shown.name}</span>
              <button
                type="button"
                className="attachment-remove"
                onClick={() => setDrafts((all) => all.filter((d) => d.id !== draft.id))}
                aria-label={t("composer.remove", { name: draft.shown.name })}
                title={t("composer.remove", { name: draft.shown.name })}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div
        ref={input}
        className="composer-input"
        role="textbox"
        aria-multiline="true"
        aria-label={placeholder}
        aria-disabled={disabled || undefined}
        data-placeholder={placeholder}
        data-empty={text.trim() === "" ? "true" : undefined}
        contentEditable={!disabled}
        suppressContentEditableWarning
        spellCheck={false}
        onInput={sync}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onCopy={onCopy}
        onCut={onCopy}
      />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        className="composer-file-input"
        onChange={(e) => {
          void attach([...(e.target.files ?? [])].map((file) => ({ file, isFolder: false })));
          e.target.value = "";
        }}
      />
      <div className="composer-bar">
        <button type="button" className="chip icon-chip" onClick={() => picker.current?.click()} disabled={disabled} aria-label={t("composer.attach")} title={t("composer.attach")}>
          <Paperclip size={15} />
        </button>
        <button type="button" className="chip icon-chip" onClick={startMention} disabled={disabled} aria-label={t("composer.mention")} title={t("composer.mention")}>
          <AtSign size={15} />
        </button>
        {projectPicker ? (
          <Menu<string>
            label={t("composer.project")}
            className="project-menu"
            options={projectPicker.options}
            selected={workspace}
            onSelect={projectPicker.onSelect}
            placeholder={t("composer.noProjects")}
            footer={(close) => (
              <>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item menu-link"
                  onClick={() => {
                    close();
                    projectPicker.onCreate();
                  }}
                >
                  <FolderPlus size={15} />
                  {t("project.create")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item menu-link"
                  onClick={() => {
                    close();
                    projectPicker.onAddExisting();
                  }}
                >
                  <FolderOpen size={15} />
                  {t("project.useExisting")}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item menu-link"
                  onClick={() => {
                    close();
                    projectPicker.onClone();
                  }}
                >
                  <GitBranch size={15} />
                  {t("project.clone")}
                </button>
              </>
            )}
            trigger={({ open, toggle }) => (
              <button
                type="button"
                className={`chip project-chip ${open ? "open" : ""}`}
                onClick={toggle}
                aria-haspopup="menu"
                aria-expanded={open}
                title={workspace ?? undefined}
              >
                <Folder size={14} />
                <span className="chip-text">{workspace ? workspaceLabel : t("composer.chooseFolder")}</span>
                <ChevronDown size={13} className="chip-caret" />
              </button>
            )}
          />
        ) : (
          <span className="chip static" title={workspace ?? undefined}>
            <Folder size={14} />
            <span className="chip-text">{workspaceLabel}</span>
          </span>
        )}
        {worktreePicker && (
          <Menu<"local" | "worktree">
            label={t("composer.where")}
            options={[
              { value: "local", label: t("where.local"), description: t("where.local.description", { branch: worktreePicker.branch ?? t("where.noBranch") }) },
              { value: "worktree", label: t("where.worktree"), description: t("where.worktree.description") },
            ]}
            selected={worktreePicker.on ? "worktree" : "local"}
            onSelect={(value) => worktreePicker.onChange(value === "worktree")}
            trigger={({ open, toggle }) => (
              <button
                type="button"
                className={`chip where-chip ${open ? "open" : ""} ${worktreePicker.on ? "on" : ""}`}
                onClick={toggle}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={t("composer.where")}
                title={worktreePicker.on ? t("where.worktree") : `${t("where.local")} · ${worktreePicker.branch ?? t("where.noBranch")}`}
              >
                <GitBranch size={14} />
                <span className="chip-text">{worktreePicker.on ? t("where.worktree.short") : (worktreePicker.branch ?? t("where.noBranch"))}</span>
                <ChevronDown size={13} className="chip-caret" />
              </button>
            )}
          />
        )}
        <Menu<PermissionMode>
          label={t("composer.permissionMode")}
          options={PERMISSION_MODES.map((mode) => ({
            value: mode,
            label: t(`mode.${mode}` as MessageKey),
            description: t(`mode.${mode}.description` as MessageKey),
          }))}
          selected={permissionMode}
          onSelect={onPermissionMode}
          trigger={({ open, toggle }) => (
            <button
              type="button"
              className={`chip mode-chip ${open ? "open" : ""} ${permissionMode === "bypass" ? "warning" : ""}`}
              onClick={toggle}
              aria-haspopup="menu"
              aria-expanded={open}
              aria-label={t("composer.permissionMode")}
              title={t(`mode.${permissionMode}` as MessageKey)}
            >
              <ShieldCheck size={14} />
              <span className="chip-text">{t(`mode.${permissionMode}` as MessageKey)}</span>
              <ChevronDown size={13} className="chip-caret" />
            </button>
          )}
        />
        <span className="spacer" />
        {props.context && <ContextMeter {...props.context} />}
        <ModelMenu modelLabel={modelLabel} effort={effort} onEffort={props.onEffort} picker={modelPicker} />
        {busy && (
          <button type="button" className="send-button stop" onClick={onStop} aria-label={t("composer.stop")} title={t("composer.stop")}>
            <Square size={11} fill="currentColor" />
          </button>
        )}
        {(!busy || canSend) && (
          <button
            type="button"
            className="send-button"
            onClick={send}
            disabled={!canSend}
            aria-label={t(busy ? "composer.queue" : "composer.send")}
            title={t(busy ? "composer.queue" : "composer.send")}
          >
            <ArrowUp size={17} strokeWidth={2.4} />
          </button>
        )}
      </div>
    </div>
  );
}
