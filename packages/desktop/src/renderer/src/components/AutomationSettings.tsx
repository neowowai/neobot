import type { Hook, HookEvent, HookInput, Memory, Project, Settings } from "@neobot/protocol";
import { NotebookPen, Pencil, Plus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { type MessageKey, useI18n } from "../i18n";
import { neobot } from "../neobot";
import { projectLabel } from "../sidebar";
import { errorMessage } from "../state";
import { Switch } from "./CustomizePage";

const EVERYWHERE = "";
const HOOK_EVENTS: readonly HookEvent[] = ["before_tool", "after_tool", "task_done"];

/** The projects a note or a hook can be for: the ones in the sidebar, and any other it is already for. */
function scopeOptions(projects: readonly Project[], also: readonly (string | null)[]): string[] {
  const known = projects.filter((p) => !p.hidden).map((p) => p.path);
  return [...new Set([...known, ...also.filter((p): p is string => p !== null)])];
}

function ScopeSelect({ value, projects, also, label, onChange }: { value: string | null; projects: readonly Project[]; also: readonly (string | null)[]; label: string; onChange(value: string | null): void }) {
  const { t } = useI18n();
  return (
    <select className="input select" aria-label={label} value={value ?? EVERYWHERE} onChange={(e) => onChange(e.target.value === EVERYWHERE ? null : e.target.value)}>
      <option value={EVERYWHERE}>{t("scope.everywhere")}</option>
      {scopeOptions(projects, [...also, value]).map((dir) => (
        <option key={dir} value={dir}>
          {projectLabel(projects, dir)}
        </option>
      ))}
    </select>
  );
}

/** The notes kept for later tasks: read, corrected, deleted and added to by hand. */
export function MemorySection({ settings, onChange, onError }: { settings: Settings; onChange(patch: Partial<Settings>): void; onError(message: string | null): void }) {
  const { t } = useI18n();
  const [notes, setNotes] = useState<Memory[] | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; text: string; project: string | null } | null>(null);
  const failed = (err: unknown) => onError(errorMessage(err));

  useEffect(() => {
    neobot.listMemories().then(setNotes, (err: unknown) => onError(errorMessage(err)));
  }, [onError]);

  const save = () => {
    if (!editing) return;
    onError(null);
    neobot.saveMemory({ text: editing.text, project: editing.project }, editing.id).then((next) => {
      setNotes(next);
      setEditing(null);
    }, failed);
  };

  const scopes = [null, ...scopeOptions([], (notes ?? []).map((n) => n.project))];
  return (
    <>
      <h3 className="settings-heading">{t("settings.memory")}</h3>
      <p className="section-hint">{t("settings.memory.hint")}</p>
      <div className="control-card">
        <div className="control-head">
          <span className="control-icon">
            <NotebookPen size={17} />
          </span>
          <span className="choice-text">
            <span className="control-title">{t("settings.memory.title")}</span>
            <span className="muted small">{t("settings.memory.description")}</span>
          </span>
          <Switch checked={settings.memory} label={t("settings.memory.title")} onChange={(memory) => onChange({ memory })} />
        </div>
      </div>
      {notes !== null && notes.length === 0 && editing === null && <p className="muted small">{t("settings.memory.none")}</p>}
      <div className="rules">
        {scopes.map((scope) => {
          const own = (notes ?? []).filter((n) => n.project === scope);
          if (own.length === 0) return null;
          return (
            <div key={scope ?? EVERYWHERE} className="rules-project">
              <div className="rules-project-name" title={scope ?? undefined}>
                {scope === null ? t("scope.everywhere") : projectLabel(settings.projects, scope)}
              </div>
              {own.map((note) => (
                <div key={note.id} className="rules-row note-row">
                  <span className="note-text">{note.text}</span>
                  <button
                    type="button"
                    className="icon-button small"
                    aria-label={t("settings.memory.edit", { text: note.text })}
                    title={t("common.edit")}
                    onClick={() => setEditing({ id: note.id, text: note.text, project: note.project })}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-button small"
                    aria-label={t("settings.memory.remove", { text: note.text })}
                    title={t("common.delete")}
                    onClick={() => void neobot.removeMemory(note.id).then(setNotes, failed)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          );
        })}
      </div>
      {editing ? (
        <form
          className="automation-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <textarea
            className="input textarea"
            rows={3}
            autoFocus
            maxLength={600}
            aria-label={t("settings.memory.text")}
            placeholder={t("settings.memory.placeholder")}
            value={editing.text}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          />
          <div className="automation-form-row">
            <ScopeSelect
              value={editing.project}
              projects={settings.projects}
              also={(notes ?? []).map((n) => n.project)}
              label={t("scope.label")}
              onChange={(project) => setEditing({ ...editing, project })}
            />
            <span className="spacer" />
            <button type="button" className="button ghost small" onClick={() => setEditing(null)}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="button primary small" disabled={editing.text.trim() === ""}>
              {t("settings.memory.keep")}
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="button small automation-add" onClick={() => setEditing({ id: null, text: "", project: null })}>
          <Plus size={14} />
          {t("settings.memory.add")}
        </button>
      )}
    </>
  );
}

interface HookDraft extends HookInput {
  id: string | null;
  /** The tools as typed: names with commas between them. */
  toolsText: string;
}

/** The user's hooks: commands of theirs that run around the agent's tool calls. */
export function HooksSection({ projects, onError }: { projects: readonly Project[]; onError(message: string | null): void }) {
  const { t } = useI18n();
  const [hooks, setHooks] = useState<Hook[] | null>(null);
  const [draft, setDraft] = useState<HookDraft | null>(null);
  const failed = (err: unknown) => onError(errorMessage(err));

  useEffect(() => {
    neobot.listHooks().then(setHooks, (err: unknown) => onError(errorMessage(err)));
  }, [onError]);

  const save = () => {
    if (!draft) return;
    onError(null);
    const { id, toolsText, ...input } = draft;
    const tools = toolsText.split(/[\s,]+/).filter(Boolean);
    neobot.saveHook({ ...input, tools }, id).then((next) => {
      setHooks(next);
      setDraft(null);
    }, failed);
  };
  const toggle = ({ id, ...hook }: Hook, enabled: boolean) => void neobot.saveHook({ ...hook, enabled }, id).then(setHooks, failed);

  return (
    <>
      <h3 className="settings-heading">{t("settings.hooks")}</h3>
      <p className="section-hint">{t("settings.hooks.hint")}</p>
      {hooks !== null && hooks.length === 0 && draft === null && <p className="muted small">{t("settings.hooks.none")}</p>}
      <div className="rules">
        {(hooks ?? []).map((hook) => (
          <div key={hook.id} className="rules-project hook-card">
            <div className="hook-head">
              <span className="hook-when">
                {t(`hook.${hook.event}` as MessageKey)}
                {hook.event !== "task_done" && <span className="muted"> · {hook.tools.length > 0 ? hook.tools.join(", ") : t("hook.everyTool")}</span>}
                <span className="muted"> · {hook.project === null ? t("scope.everywhere") : projectLabel(projects, hook.project)}</span>
              </span>
              <span className="spacer" />
              <button
                type="button"
                className="icon-button small"
                aria-label={t("settings.hooks.edit", { command: hook.command })}
                title={t("common.edit")}
                onClick={() => setDraft({ ...hook, toolsText: hook.tools.join(", ") })}
              >
                <Pencil size={13} />
              </button>
              <button
                type="button"
                className="icon-button small"
                aria-label={t("settings.hooks.remove", { command: hook.command })}
                title={t("common.delete")}
                onClick={() => void neobot.removeHook(hook.id).then(setHooks, failed)}
              >
                <X size={13} />
              </button>
              <Switch checked={hook.enabled} label={t("settings.hooks.enabled", { command: hook.command })} onChange={(enabled) => toggle(hook, enabled)} />
            </div>
            <pre className="hook-command">{hook.command}</pre>
          </div>
        ))}
      </div>
      {draft ? (
        <form
          className="automation-form"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="segmented" role="radiogroup" aria-label={t("settings.hooks.when")}>
            {HOOK_EVENTS.map((event) => (
              <button key={event} type="button" role="radio" aria-checked={draft.event === event} className={draft.event === event ? "selected" : ""} onClick={() => setDraft({ ...draft, event })}>
                {t(`hook.${event}` as MessageKey)}
              </button>
            ))}
          </div>
          <p className="muted small">{t(`hook.${draft.event}.hint` as MessageKey)}</p>
          {draft.event !== "task_done" && (
            <label className="field">
              <span className="field-label">{t("settings.hooks.tools")}</span>
              <input
                className="input mono"
                aria-label={t("settings.hooks.tools")}
                spellCheck={false}
                placeholder="edit_file, write_file"
                value={draft.toolsText}
                onChange={(e) => setDraft({ ...draft, toolsText: e.target.value })}
              />
              <span className="field-hint">{t("settings.hooks.tools.hint")}</span>
            </label>
          )}
          <label className="field">
            <span className="field-label">{t("settings.hooks.command")}</span>
            <textarea
              className="input textarea mono"
              aria-label={t("settings.hooks.command")}
              rows={3}
              autoFocus
              spellCheck={false}
              placeholder={'npx prettier --write "$NEOBOT_FILE"'}
              value={draft.command}
              onChange={(e) => setDraft({ ...draft, command: e.target.value })}
            />
            <span className="field-hint">{t("settings.hooks.command.hint")}</span>
          </label>
          <div className="automation-form-row">
            <ScopeSelect value={draft.project} projects={projects} also={(hooks ?? []).map((h) => h.project)} label={t("scope.label")} onChange={(project) => setDraft({ ...draft, project })} />
            <span className="spacer" />
            <button type="button" className="button ghost small" onClick={() => setDraft(null)}>
              {t("common.cancel")}
            </button>
            <button type="submit" className="button primary small" disabled={draft.command.trim() === ""}>
              {t("common.save")}
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          className="button small automation-add"
          onClick={() => setDraft({ id: null, event: "after_tool", tools: [], toolsText: "", command: "", project: null, enabled: true })}
        >
          <Plus size={14} />
          {t("settings.hooks.add")}
        </button>
      )}
    </>
  );
}
