import type { KeyCheck, KeyStatus, ProjectRules, ProviderId, Settings } from "@neobot/protocol";
import type { UpdateState } from "../../../shared/ipc";
import { Check, CircleAlert, CircleCheck, Cpu, Database, Globe, KeyRound, LoaderCircle, MousePointerClick, NotebookPen, Settings2, ShieldCheck, Workflow, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { type ComputerAccess, type ComputerAccessKind, STOP_SHORTCUT_LABEL } from "../../../shared/ipc";
import { LANGUAGE_NAMES, type MessageKey, useI18n } from "../i18n";
import { ANTHROPIC_MODELS, EFFORTS, PERMISSION_MODES, PROVIDERS, providerInfo, providerKey } from "../options";
import { errorMessage, folderName } from "../state";
import { neobot } from "../neobot";
import { HooksSection, MemorySection } from "./AutomationSettings";
import { Switch } from "./CustomizePage";
import { describeCheck, KeyForm } from "./KeyForm";

export type SettingsSection = "general" | "models" | "permissions" | "memory" | "hooks" | "control" | "data";
type Section = SettingsSection;

interface SettingsPageProps {
  settings: Settings;
  keyStatuses: Record<ProviderId, KeyStatus>;
  dataDir: string;
  version: string;
  platform: string;
  update: UpdateState;
  initialSection?: Section;
  onSettings(settings: Settings): void;
  onKeyStatus(status: KeyStatus): void;
  /** Closes Settings and starts a new task with this text in the box. */
  onTry(text: string): void;
  onClose(): void;
}

const SECTIONS: { id: Section; key: MessageKey; icon: typeof Cpu }[] = [
  { id: "general", key: "settings.general", icon: Settings2 },
  { id: "models", key: "settings.models", icon: Cpu },
  { id: "permissions", key: "settings.permissions", icon: ShieldCheck },
  { id: "memory", key: "settings.memory", icon: NotebookPen },
  { id: "hooks", key: "settings.hooks", icon: Workflow },
  { id: "control", key: "settings.control.nav", icon: MousePointerClick },
  { id: "data", key: "settings.data", icon: Database },
];

export function SettingsPage(props: SettingsPageProps) {
  const { settings, keyStatuses, dataDir, version, platform, update: appUpdate, initialSection = "general", onSettings, onKeyStatus, onTry, onClose } = props;
  const { t } = useI18n();
  const [section, setSection] = useState<Section>(initialSection);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function update(patch: Partial<Settings>) {
    setError(null);
    try {
      onSettings(await neobot.updateSettings(patch));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="settings" role="dialog" aria-modal="true" aria-labelledby="settings-title">
        <nav className="settings-nav">
          <h2 id="settings-title" className="settings-title">
            {t("settings.title")}
          </h2>
          {SECTIONS.map(({ id, key, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`nav-item ${section === id ? "active" : ""}`}
              onClick={() => setSection(id)}
            >
              <Icon size={16} />
              <span className="nav-label">{t(key)}</span>
            </button>
          ))}
        </nav>
        <div className="settings-content">
          <button type="button" className="icon-button settings-close" aria-label={t("common.close")} onClick={onClose}>
            <X size={18} />
          </button>
          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}

          {section === "general" && (
            <>
              <h3 className="settings-heading">{t("settings.general")}</h3>
              <Row label={t("settings.language")}>
                <Segmented
                  value={settings.language}
                  options={[
                    { value: "system", label: t("settings.language.system") },
                    { value: "en", label: LANGUAGE_NAMES.en },
                    { value: "zh-CN", label: LANGUAGE_NAMES["zh-CN"] },
                  ]}
                  onChange={(language) => void update({ language })}
                />
              </Row>
              <Row label={t("settings.theme")}>
                <Segmented
                  value={settings.theme}
                  options={[
                    { value: "system", label: t("settings.theme.system") },
                    { value: "light", label: t("settings.theme.light") },
                    { value: "dark", label: t("settings.theme.dark") },
                  ]}
                  onChange={(theme) => void update({ theme })}
                />
              </Row>
              <Row label={t("settings.notifications")} hint={t("settings.notifications.hint")}>
                <Switch checked={settings.notifications} label={t("settings.notifications")} onChange={(notifications) => void update({ notifications })} />
              </Row>
              <Row label={t("settings.version")}>
                <span className="muted">NeoBot {version}</span>
              </Row>
              <Row label={t("settings.update")}>
                <UpdateStatus state={appUpdate} onError={setError} />
              </Row>
            </>
          )}

          {section === "models" && (
            <ModelsSection
              settings={settings}
              keyStatuses={keyStatuses}
              onSettings={onSettings}
              onKeyStatus={onKeyStatus}
              onError={setError}
              onEffort={(effort) => void update({ effort })}
            />
          )}

          {section === "permissions" && (
            <>
              <h3 className="settings-heading">{t("settings.permissions")}</h3>
              <p className="section-hint">{t("settings.defaultMode.hint")}</p>
              <div className="choice-list">
                {PERMISSION_MODES.map((mode) => (
                  <label key={mode} className="choice">
                    <input
                      type="radio"
                      name="permission-mode"
                      checked={settings.permissionMode === mode}
                      onChange={() => void update({ permissionMode: mode })}
                    />
                    <span className="choice-text">
                      <span>{t(`mode.${mode}` as MessageKey)}</span>
                      <span className="muted small">{t(`mode.${mode}.description` as MessageKey)}</span>
                    </span>
                  </label>
                ))}
              </div>
              <h3 className="settings-heading spaced">{t("settings.sandbox")}</h3>
              <div className="control-card">
                <div className="control-head">
                  <span className="control-icon">
                    <ShieldCheck size={17} />
                  </span>
                  <span className="choice-text">
                    <span className="control-title">{t("settings.sandbox.title")}</span>
                    <span className="muted small">{t("settings.sandbox.description")}</span>
                  </span>
                  {platform === "darwin" && (
                    <Switch checked={settings.sandbox} label={t("settings.sandbox.title")} onChange={(sandbox) => void update({ sandbox })} />
                  )}
                </div>
                {platform !== "darwin" && <p className="control-note">{t("settings.sandbox.unsupported")}</p>}
                {platform === "darwin" && !settings.sandbox && <p className="control-note warn">{t("settings.sandbox.off")}</p>}
              </div>
              <h3 className="settings-heading spaced">{t("settings.rules")}</h3>
              <p className="section-hint">{t("settings.rules.hint")}</p>
              <SavedRules onError={setError} />
              <h3 className="settings-heading spaced">{t("settings.webSearch")}</h3>
              <p className="section-hint">{t("settings.webSearch.hint")}</p>
              <Segmented
                value={settings.webSearch.engine}
                options={(["duckduckgo", "searxng"] as const).map((engine) => ({ value: engine, label: t(`settings.webSearch.${engine}`) }))}
                onChange={(engine) => void update({ webSearch: { ...settings.webSearch, engine } })}
              />
              {settings.webSearch.engine === "searxng" && (
                <SearchAddress
                  key={settings.webSearch.url ?? ""}
                  saved={settings.webSearch.url}
                  onSave={(url) => void update({ webSearch: { ...settings.webSearch, url } })}
                />
              )}
            </>
          )}

          {section === "memory" && <MemorySection settings={settings} onChange={(patch) => void update(patch)} onError={setError} />}

          {section === "hooks" && <HooksSection projects={settings.projects} onError={setError} />}

          {section === "control" && (
            <ControlSection settings={settings} platform={platform} onChange={(patch) => void update(patch)} onTry={onTry} />
          )}

          {section === "data" && (
            <>
              <h3 className="settings-heading">{t("settings.data")}</h3>
              <p className="section-hint">{t("settings.data.where", { path: dataDir })}</p>
              <div>
                <button type="button" className="button" onClick={() => void neobot.openDataFolder()}>
                  {t("settings.data.open")}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface ControlSectionProps {
  settings: Settings;
  platform: string;
  onChange(patch: Partial<Settings>): void;
  /** Starts a new task with this text in the box. */
  onTry(text: string): void;
}

function ControlSection({ settings, platform, onChange, onTry }: ControlSectionProps) {
  const { t } = useI18n();
  const [access, setAccess] = useState<ComputerAccess | null>(null);
  const supported = platform === "darwin";
  const watching = supported && settings.computerControl;

  // The user grants these in System Settings while this page stays open behind it.
  useEffect(() => {
    let live = true;
    const refresh = () => void neobot.computerAccess().then((next) => live && setAccess(next), () => {});
    refresh();
    const timer = watching ? setInterval(refresh, 1500) : null;
    return () => {
      live = false;
      if (timer) clearInterval(timer);
    };
  }, [watching]);

  const request = (kind: ComputerAccessKind) => void neobot.requestComputerAccess(kind).then(setAccess, () => {});
  const ready = access?.accessibility === true && access.screen;
  const done = access ? Number(access.accessibility) + Number(access.screen) : 0;
  return (
    <>
      <h3 className="settings-heading">{t("settings.control")}</h3>
      <p className="section-hint">{t("settings.control.hint")}</p>

      <div className="control-card">
        <div className="control-head">
          <span className="control-icon">
            <Globe size={17} />
          </span>
          <span className="choice-text">
            <span className="control-title">{t("settings.control.browser")}</span>
            <span className="muted small">{t("settings.control.browser.description")}</span>
          </span>
          <Switch checked={settings.browserControl} label={t("settings.control.browser")} onChange={(browserControl) => onChange({ browserControl })} />
        </div>
      </div>

      <div className="control-card">
        <div className="control-head">
          <span className="control-icon">
            <MousePointerClick size={17} />
          </span>
          <span className="choice-text">
            <span className="control-title">
              {t("settings.control.computer")}
              {watching && access && (
                <span className={`badge ${ready ? "ok" : "todo"}`}>
                  {ready ? t("settings.control.ready") : t("settings.control.progress", { done, total: 2 })}
                </span>
              )}
            </span>
            <span className="muted small">
              {supported ? t("settings.control.computer.description", { shortcut: STOP_SHORTCUT_LABEL }) : t("settings.control.computer.unsupported")}
            </span>
          </span>
          {supported && (
            <Switch checked={settings.computerControl} label={t("settings.control.computer")} onChange={(computerControl) => onChange({ computerControl })} />
          )}
        </div>

        {watching && access?.supported && (
          <ol className="setup-steps">
            <SetupStep
              number={1}
              done={access.accessibility}
              title={t("settings.control.step.accessibility")}
              detail={t("settings.control.step.accessibility.detail", { app: access.appName })}
            >
              <button type="button" className="button small" onClick={() => request("accessibility")}>
                {t("settings.control.access.open")}
              </button>
            </SetupStep>
            <SetupStep
              number={2}
              done={access.screen}
              title={t("settings.control.step.screen")}
              detail={t("settings.control.step.screen.detail", { app: access.appName })}
            >
              <button type="button" className="button small" onClick={() => request("screen")}>
                {t("settings.control.access.open")}
              </button>
              <button type="button" className="button small ghost" onClick={() => void neobot.relaunch()}>
                {t("settings.control.relaunch")}
              </button>
            </SetupStep>
            <SetupStep
              number={3}
              done={false}
              waiting={!ready}
              title={t("settings.control.step.try")}
              detail={t("settings.control.step.try.detail", { shortcut: STOP_SHORTCUT_LABEL })}
            >
              <button type="button" className="button small primary" disabled={!ready} onClick={() => onTry(t("settings.control.try.prompt"))}>
                {t("settings.control.try")}
              </button>
            </SetupStep>
            {!access.packaged && <li className="setup-note">{t("settings.control.devNote", { app: access.appName })}</li>}
          </ol>
        )}
      </div>
    </>
  );
}

interface SetupStepProps {
  number: number;
  done: boolean;
  /** An earlier step is still open. */
  waiting?: boolean;
  title: string;
  detail: string;
  /** What to do about it, shown until the step is done. */
  children: ReactNode;
}

function SetupStep({ number, done, waiting, title, detail, children }: SetupStepProps) {
  const { t } = useI18n();
  return (
    <li className={`setup-step ${done ? "done" : ""} ${waiting ? "waiting" : ""}`}>
      <span className="setup-mark" aria-hidden="true">
        {done ? <Check size={13} strokeWidth={3} /> : number}
      </span>
      <span className="setup-text">
        <span className="setup-title">{title}</span>
        <span className="muted small">{detail}</span>
      </span>
      <span className="setup-actions">{done ? <span className="setup-done">{t("settings.control.access.granted")}</span> : children}</span>
    </li>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="settings-row">
      <div className="settings-row-label">
        {label}
        {hint && <div className="settings-row-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>(props: { value: T; options: { value: T; label: string }[]; onChange(value: T): void }) {
  return (
    <div className="segmented" role="radiogroup">
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={props.value === o.value}
          className={props.value === o.value ? "selected" : ""}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A saved rule in words: what kind of thing is always allowed, and which. */
export function ruleLabel(rule: string): { key: MessageKey; what: string } {
  const at = rule.indexOf(":");
  const kind = at === -1 ? "" : rule.slice(0, at);
  const what = rule.slice(at + 1);
  if (rule === "memory") return { key: "rules.memory", what: "" };
  switch (kind) {
    case "bash":
      return { key: "rules.bash", what };
    case "bash-unsandboxed":
      return { key: "rules.bashOutside", what };
    case "web":
      return { key: "rules.web", what };
    case "browser":
      return what.startsWith("file:") ? { key: "rules.browserFile", what: what.slice(5) } : { key: "rules.browser", what };
    case "computer":
      return { key: "rules.computer", what };
    case "connector":
      return { key: "rules.connector", what: what.slice(what.indexOf(":") + 1) };
    case "connector-add":
      return { key: "rules.connectorAdd", what };
    default:
      return { key: "rules.other", what: rule };
  }
}

/** Every "always allow" the user has given, by project, each with a way to take it back. */
function SavedRules({ onError }: { onError(message: string | null): void }) {
  const { t } = useI18n();
  const [projects, setProjects] = useState<ProjectRules[] | null>(null);
  useEffect(() => {
    neobot.listPermissionRules().then(setProjects, (err: unknown) => onError(errorMessage(err)));
  }, [onError]);
  if (projects === null) return null;
  if (projects.length === 0) return <p className="muted small">{t("settings.rules.none")}</p>;
  return (
    <div className="rules">
      {projects.map((project) => (
        <div key={project.workspace} className="rules-project">
          <div className="rules-project-name" title={project.workspace}>
            {folderName(project.workspace)}
          </div>
          {project.rules.map((rule) => {
            const { key, what } = ruleLabel(rule);
            return (
              <div key={rule} className="rules-row">
                <span className="rules-text">{t(key, { what })}</span>
                <button
                  type="button"
                  className="icon-button small"
                  aria-label={t("settings.rules.remove", { rule: t(key, { what }) })}
                  title={t("settings.rules.remove", { rule: t(key, { what }) })}
                  onClick={() =>
                    void neobot.removePermissionRule(project.workspace, rule).then(setProjects, (err: unknown) => onError(errorMessage(err)))
                  }
                >
                  <X size={13} />
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** Where an update stands, and the one thing the user can do about it now. */
function UpdateStatus({ state, onError }: { state: UpdateState; onError(message: string | null): void }) {
  const { t } = useI18n();
  const run = (action: () => Promise<unknown>) => () => {
    onError(null);
    action().catch((err: unknown) => onError(errorMessage(err)));
  };
  const button = (label: string, action: () => Promise<unknown>, primary = false) => (
    <button type="button" className={`button small ${primary ? "primary" : ""}`} onClick={run(action)}>
      {label}
    </button>
  );
  switch (state.status) {
    case "unsupported":
      return <span className="muted">{t("update.unsupported")}</span>;
    case "checking":
      return (
        <span className="update-status muted" role="status">
          <LoaderCircle size={13} className="spin" />
          {t("update.checking")}
        </span>
      );
    case "available":
      return (
        <span className="update-status" role="status">
          {t("update.available", { version: state.version })}
          {button(t("update.download"), () => neobot.downloadUpdate(), true)}
        </span>
      );
    case "downloading":
      return (
        <span className="update-status muted" role="status">
          <LoaderCircle size={13} className="spin" />
          {t("update.downloading", { version: state.version, percent: state.percent })}
        </span>
      );
    case "ready":
      return (
        <span className="update-status" role="status">
          {t("update.ready", { version: state.version })}
          {button(t("update.install"), () => neobot.installUpdate(), true)}
        </span>
      );
    case "error":
      return (
        <span className="update-status" role="status">
          <span className="muted">{t("update.error", { detail: state.message })}</span>
          {button(t("update.retry"), () => neobot.checkForUpdate())}
        </span>
      );
    case "idle":
      return (
        <span className="update-status" role="status">
          <span className="muted">{t(state.checkedAt ? "update.current" : "update.notChecked")}</span>
          {button(t("update.check"), () => neobot.checkForUpdate())}
        </span>
      );
  }
}

function SearchAddress({ saved, onSave }: { saved: string | null; onSave(url: string | null): void }) {
  const { t } = useI18n();
  const [value, setValue] = useState(saved ?? "");
  return (
    <label className="field spaced">
      <span className="field-label">{t("settings.webSearch.url")}</span>
      <input
        className="input mono"
        name="searxng-url"
        placeholder="https://search.example.com"
        spellCheck={false}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => {
          const next = value.trim() === "" ? null : value.trim();
          if (next !== saved) onSave(next);
        }}
      />
    </label>
  );
}

interface ModelsSectionProps {
  settings: Settings;
  keyStatuses: Record<ProviderId, KeyStatus>;
  onSettings(settings: Settings): void;
  onKeyStatus(status: KeyStatus): void;
  onError(message: string | null): void;
  onEffort(effort: Settings["effort"]): void;
}

function ModelsSection({ settings, keyStatuses, onSettings, onKeyStatus, onError, onEffort }: ModelsSectionProps) {
  const { t } = useI18n();
  const [viewing, setViewing] = useState<ProviderId>(settings.provider);
  return (
    <>
      <h3 className="settings-heading">{t("settings.providers")}</h3>
      <p className="section-hint">{t("settings.providers.hint")}</p>
      <div className="provider-tabs" role="tablist">
        {PROVIDERS.map((p) => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={viewing === p.id}
            className={`provider-tab ${viewing === p.id ? "selected" : ""}`}
            onClick={() => setViewing(p.id)}
          >
            <span className="provider-tab-name">{t(providerKey(p.id, "name"))}</span>
            <span className={`provider-tab-state ${settings.provider === p.id ? "in-use" : ""}`}>
              {settings.provider === p.id
                ? t("settings.provider.inUse")
                : keyStatuses[p.id].configured
                  ? t("settings.provider.saved")
                  : t("settings.provider.notSet")}
            </span>
          </button>
        ))}
      </div>
      <ProviderPanel
        key={viewing}
        provider={viewing}
        settings={settings}
        keyStatus={keyStatuses[viewing]}
        onSettings={onSettings}
        onKeyStatus={onKeyStatus}
        onError={onError}
      />
      <h3 className="settings-heading spaced">{t("settings.effort")}</h3>
      <p className="section-hint">{t("settings.effort.hint")}</p>
      <Segmented
        value={settings.effort}
        options={EFFORTS.map((e) => ({ value: e, label: t(`effort.${e}` as MessageKey) }))}
        onChange={onEffort}
      />
    </>
  );
}

interface ProviderPanelProps {
  provider: ProviderId;
  settings: Settings;
  keyStatus: KeyStatus;
  onSettings(settings: Settings): void;
  onKeyStatus(status: KeyStatus): void;
  onError(message: string | null): void;
}

function ProviderPanel({ provider, settings, keyStatus, onSettings, onKeyStatus, onError }: ProviderPanelProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const info = providerInfo(provider);
  const name = t(providerKey(provider, "name"));
  const saved = settings.providers[provider];
  const [replacing, setReplacing] = useState(false);
  const [check, setCheck] = useState<KeyCheck | "checking" | null>(null);
  const [baseURL, setBaseURL] = useState(saved.baseURL ?? "");
  const [model, setModel] = useState(saved.model);
  const [contextWindow, setContextWindow] = useState(saved.contextWindow === null ? "" : String(saved.contextWindow));
  const [models, setModels] = useState<string[]>(provider === "anthropic" ? ANTHROPIC_MODELS.map((m) => m.id) : []);
  const listId = useId();

  useEffect(() => {
    if (provider === "anthropic" || !keyStatus.configured) return;
    let live = true;
    neobot.listModels(provider).then(
      (ids) => live && setModels(ids),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [provider, keyStatus.configured, saved.baseURL]);

  async function updateProvider(patch: { model?: string; baseURL?: string | null; contextWindow?: number | null }) {
    onError(null);
    try {
      const next = await neobot.updateProvider(provider, patch);
      onSettings(next);
      setBaseURL(next.providers[provider].baseURL ?? "");
      setContextWindow(next.providers[provider].contextWindow === null ? "" : String(next.providers[provider].contextWindow));
      setCheck(null);
    } catch (err) {
      onError(errorMessage(err));
    }
  }

  async function testKey() {
    setCheck("checking");
    setCheck(await neobot.checkKey(provider, null).catch((err: unknown) => ({ ok: false, code: "error" as const, detail: errorMessage(err) })));
  }

  return (
    <div className="provider-panel">
      <p className="muted small">{t(providerKey(provider, "description"))}</p>
      {replacing || !keyStatus.configured ? (
        <KeyForm
          key={provider}
          provider={provider}
          settings={settings}
          submitLabel={t("key.check")}
          onCancel={keyStatus.configured ? () => setReplacing(false) : undefined}
          onSaved={(status, next) => {
            onKeyStatus(status);
            onSettings(next);
            setModel(next.providers[provider].model);
            setBaseURL(next.providers[provider].baseURL ?? "");
            setReplacing(false);
            setCheck(null);
          }}
        />
      ) : (
        <>
          <div className="key-row">
            <KeyRound size={16} className="muted" />
            <span className="mono key-hint">{keyStatus.hint}</span>
            <span className="badge">{t("settings.key.saved")}</span>
            <span className="spacer" />
            <button type="button" className="button small" onClick={() => void testKey()} disabled={check === "checking"}>
              {check === "checking" && <LoaderCircle size={13} className="spin" />}
              {t("settings.key.test")}
            </button>
            <button type="button" className="button small" onClick={() => setReplacing(true)}>
              {t("settings.key.replace")}
            </button>
            <button
              type="button"
              className="button small danger"
              onClick={() => void neobot.removeKey(provider).then(onKeyStatus, (err: unknown) => onError(errorMessage(err)))}
            >
              {t("settings.key.remove")}
            </button>
          </div>
          {check && check !== "checking" && (
            <p className={`check-result ${check.ok ? "ok" : "bad"}`} role="status">
              {check.ok ? <CircleCheck size={15} /> : <CircleAlert size={15} />}
              {describeCheck(i18n, check)}
            </p>
          )}
          <label className="field">
            <span className="field-label">{t("key.model")}</span>
            <input
              className="input mono"
              name="model"
              list={listId}
              placeholder={t("key.modelPlaceholder")}
              spellCheck={false}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              onBlur={() => model.trim() !== saved.model && void updateProvider({ model: model.trim() })}
            />
            <datalist id={listId}>
              {models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <span className="field-hint">{t("settings.model.hint")}</span>
          </label>
          <label className="field">
            <span className="field-label">{t("key.baseURL")}</span>
            <input
              className="input mono"
              name="base-url"
              placeholder={info.baseURLPlaceholder}
              spellCheck={false}
              value={baseURL}
              onChange={(e) => setBaseURL(e.target.value)}
              onBlur={() => {
                const value = baseURL.trim() === "" ? null : baseURL.trim();
                if (value !== saved.baseURL) void updateProvider({ baseURL: value });
              }}
            />
            <span className="field-hint">{t(providerKey(provider, "baseURLHint"))}</span>
          </label>
          <label className="field">
            <span className="field-label">{t("settings.contextWindow")}</span>
            <input
              className="input mono"
              name="context-window"
              inputMode="numeric"
              placeholder={t("settings.contextWindow.auto")}
              spellCheck={false}
              value={contextWindow}
              onChange={(e) => setContextWindow(e.target.value.replace(/[^\d]/g, ""))}
              onBlur={() => {
                const value = contextWindow === "" ? null : Number(contextWindow);
                if (value !== saved.contextWindow) void updateProvider({ contextWindow: value });
              }}
            />
            <span className="field-hint">{t("settings.contextWindow.hint")}</span>
          </label>
          <div className="key-row">
            {settings.provider === provider ? (
              <span className="in-use-note">
                <CircleCheck size={14} />
                {t("settings.providerInUse", { provider: name })}
              </span>
            ) : (
              <button
                type="button"
                className="button small"
                onClick={() => void neobot.updateSettings({ provider }).then(onSettings, (err: unknown) => onError(errorMessage(err)))}
              >
                {t("settings.useProvider", { provider: name })}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
