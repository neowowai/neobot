import type { ConnectorInfo, ConnectorInput, ConnectorTransport, PluginInfo, SkillInfo } from "@neobot/protocol";
import {
  BookOpen,
  ChevronRight,
  FolderOpen,
  FolderPlus,
  LoaderCircle,
  MoreHorizontal,
  Package,
  Plug,
  Plus,
  ShieldAlert,
  Upload,
  X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { joinCommandLine, rowsToRecord, type SecretRow, splitCommandLine } from "../customize";
import { type MessageKey, useI18n } from "../i18n";
import { neobot } from "../neobot";
import { fileManagerKey } from "../platform";
import { errorMessage } from "../state";
import { Dialog } from "./Dialog";
import { Popover } from "./Popover";
import { Segmented } from "./SettingsPage";

type Tab = "skills" | "connectors" | "plugins";

const TABS: { id: Tab; key: MessageKey }[] = [
  { id: "skills", key: "customize.tab.skills" },
  { id: "connectors", key: "customize.tab.connectors" },
  { id: "plugins", key: "customize.tab.plugins" },
];

const TAB_KEY = "neobot.customize.tab";

function readTab(): Tab {
  try {
    const saved = localStorage.getItem(TAB_KEY);
    return TABS.some((t) => t.id === saved) ? (saved as Tab) : "skills";
  } catch {
    return "skills";
  }
}

type Toast = (text: string, tone?: "info" | "error") => void;

/** Skills, connectors and plugins: what new tasks can use beyond the built-in tools. */
export function CustomizePage({ onToast }: { onToast: Toast }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>(readTab);
  const onError = useCallback((err: unknown) => onToast(errorMessage(err), "error"), [onToast]);

  useEffect(() => {
    try {
      localStorage.setItem(TAB_KEY, tab);
    } catch {
      // A convenience only; the first tab opens next time.
    }
  }, [tab]);

  return (
    <div className="customize">
      <div className="customize-inner">
        <h1 className="customize-title">{t("customize.title")}</h1>
        <div className="customize-bar">
          <div className="customize-tabs" role="tablist">
            {TABS.map(({ id, key }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`customize-tab ${tab === id ? "selected" : ""}`}
                onClick={() => setTab(id)}
              >
                {t(key)}
              </button>
            ))}
          </div>
          <span className="customize-note">{t("customize.appliesToNew")}</span>
        </div>
        <div role="tabpanel" className="customize-panel">
          {tab === "skills" && <SkillsTab onError={onError} onToast={onToast} />}
          {tab === "connectors" && <ConnectorsTab onError={onError} />}
          {tab === "plugins" && <PluginsTab onError={onError} onToast={onToast} />}
        </div>
      </div>
    </div>
  );
}

function SkillsTab({ onError, onToast }: { onError(err: unknown): void; onToast: Toast }) {
  const { t } = useI18n();
  const [skills, setSkills] = useState<SkillInfo[] | null>(null);
  const [viewing, setViewing] = useState<{ name: string; text: string } | null>(null);

  useEffect(() => {
    neobot.listSkills().then(setSkills, onError);
  }, [onError]);

  const apply = (request: Promise<SkillInfo[]>) => request.then(setSkills, onError);

  async function add() {
    const dir = await neobot.chooseFolder({ defaultPath: null, title: t("dialog.chooseSkill"), buttonLabel: t("dialog.choose"), workspace: false });
    if (!dir) return;
    try {
      setSkills(await neobot.installSkill(dir));
      onToast(t("skills.added"));
    } catch (err) {
      onError(err);
    }
  }

  return (
    <>
      <p className="customize-hint">{t("skills.hint")}</p>
      <div className="customize-actions">
        <button type="button" className="button small" onClick={() => void add()}>
          <FolderPlus size={14} />
          {t("skills.add")}
        </button>
        <button type="button" className="button small ghost" onClick={() => void neobot.openDataFolder("skills").catch(onError)}>
          <FolderOpen size={14} />
          {t("skills.openFolder")}
        </button>
      </div>
      <List items={skills} empty={t("skills.empty")}>
        {(skill) => (
          <article key={skill.id} className={`ext-card ${skill.enabled ? "" : "off"}`}>
            <span className="ext-icon">
              <BookOpen size={17} />
            </span>
            <div className="ext-main">
              <div className="ext-title-row">
                <h3 className="ext-name">{skill.name}</h3>
                <span className="ext-badge">
                  {skill.plugin
                    ? t("customize.fromPlugin", { plugin: skill.plugin })
                    : t(skill.source === "builtin" ? "skills.source.builtin" : "skills.source.user")}
                </span>
              </div>
              {skill.problem ? <p className="ext-problem">{t("skills.noDescription")}</p> : <p className="ext-description">{skill.description}</p>}
            </div>
            <div className="ext-controls">
              <Switch checked={skill.enabled} label={skill.name} onChange={(on) => void apply(neobot.setSkillEnabled(skill.id, on))} />
              <CardMenu
                name={skill.name}
                items={[
                  {
                    label: t("skills.view"),
                    onSelect: () => neobot.readSkill(skill.id).then((text) => setViewing({ name: skill.name, text }), onError),
                  },
                  { label: t("customize.reveal", { app: t(fileManagerKey()) }), onSelect: () => neobot.revealExtension(skill.path).catch(onError) },
                  ...(skill.source === "user"
                    ? [
                        {
                          label: t("skills.delete"),
                          danger: true,
                          onSelect: () => {
                            if (window.confirm(t("skills.deleteConfirm", { name: skill.name }))) void apply(neobot.removeSkill(skill.id));
                          },
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          </article>
        )}
      </List>
      {viewing && (
        <Dialog title={viewing.name} wide onClose={() => setViewing(null)}>
          <pre className="skill-source">{viewing.text}</pre>
        </Dialog>
      )}
    </>
  );
}

function ConnectorsTab({ onError }: { onError(err: unknown): void }) {
  const { t } = useI18n();
  const [connectors, setConnectors] = useState<ConnectorInfo[] | null>(null);
  const [editing, setEditing] = useState<ConnectorInfo | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const replace = useCallback((info: ConnectorInfo) => setConnectors((list) => list?.map((c) => (c.id === info.id ? info : c)) ?? list), []);
  const signIn = useCallback(
    (id: string) => {
      setConnectors((list) => list?.map((c) => (c.id === id ? { ...c, status: { state: "authorizing" } } : c)) ?? list);
      neobot.signInConnector(id).then(replace, onError);
    },
    [onError, replace],
  );
  /** Connects; `thenSignIn` goes on to the browser sign-in when the server asks for one, as after adding it. */
  const test = useCallback(
    (id: string, thenSignIn = false) => {
      setConnectors((list) => list?.map((c) => (c.id === id ? { ...c, status: { state: "connecting" } } : c)) ?? list);
      neobot.testConnector(id).then((info) => {
        replace(info);
        if (thenSignIn && info.status.state === "error" && info.status.code === "auth") signIn(id);
      }, onError);
    },
    [onError, replace, signIn],
  );

  /** Shows the list, and connects the enabled connectors nobody has connected yet so their state is known. */
  const show = useCallback(
    (list: ConnectorInfo[]) => {
      setConnectors(list);
      for (const c of list) if (c.enabled && c.status.state === "idle") test(c.id);
    },
    [test],
  );

  useEffect(() => {
    neobot.listConnectors().then(show, onError);
  }, [show, onError]);

  const toggleTools = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <>
      <p className="customize-hint">{t("connectors.hint")}</p>
      <div className="customize-actions">
        <button type="button" className="button small" onClick={() => setEditing("new")}>
          <Plus size={14} />
          {t("connectors.add")}
        </button>
        <button type="button" className="button small ghost" onClick={() => setImporting(true)}>
          <Upload size={14} />
          {t("connectors.import")}
        </button>
      </div>
      <List items={connectors} empty={t("connectors.empty")}>
        {(c) => (
          <article key={c.id} className={`ext-card ${c.enabled ? "" : "off"}`}>
            <span className="ext-icon">
              <Plug size={17} />
            </span>
            <div className="ext-main">
              <div className="ext-title-row">
                <h3 className="ext-name">{c.name}</h3>
                <span className="ext-badge">{t(`connectors.transport.${c.transport}` as MessageKey)}</span>
                {c.plugin && <span className="ext-badge subtle">{t("customize.fromPlugin", { plugin: c.plugin })}</span>}
              </div>
              <ConnectorTarget info={c} />
              <ConnectorState info={c} toolsOpen={expanded.has(c.id)} onToggleTools={() => toggleTools(c.id)} onSignIn={() => signIn(c.id)} />
            </div>
            <div className="ext-controls">
              <Switch
                checked={c.enabled}
                label={c.name}
                onChange={(on) =>
                  void neobot.setConnectorEnabled(c.id, on).then((list) => (on ? show(list) : setConnectors(list)), onError)
                }
              />
              <CardMenu
                name={c.name}
                items={[
                  ...(c.enabled ? [{ label: t("connectors.test"), onSelect: () => test(c.id) }] : []),
                  ...(c.signedIn ? [{ label: t("connectors.signOut"), onSelect: () => neobot.signOutConnector(c.id).then(replace, onError) }] : []),
                  ...(c.plugin
                    ? []
                    : [
                        { label: t("connectors.edit"), onSelect: () => setEditing(c) },
                        {
                          label: t("connectors.remove"),
                          danger: true,
                          onSelect: () => {
                            if (window.confirm(t("connectors.removeConfirm", { name: c.name }))) {
                              void neobot.removeConnector(c.id).then(setConnectors, onError);
                            }
                          },
                        },
                      ]),
                ]}
              />
            </div>
          </article>
        )}
      </List>
      {editing && (
        <ConnectorForm
          initial={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(list, name) => {
            setEditing(null);
            setConnectors(list);
            const saved = list.find((c) => c.name === name && c.plugin === null);
            if (saved?.enabled) test(saved.id, true);
          }}
        />
      )}
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onDone={(list) => {
            setImporting(false);
            show(list);
          }}
        />
      )}
    </>
  );
}

function ConnectorTarget({ info }: { info: ConnectorInfo }) {
  const text = info.transport === "stdio" ? joinCommandLine([info.command ?? "", ...info.args]) : (info.url ?? "");
  return (
    <p className="ext-meta mono" title={text}>
      {text}
    </p>
  );
}

function ConnectorState(props: { info: ConnectorInfo; toolsOpen: boolean; onToggleTools(): void; onSignIn(): void }) {
  const { info, toolsOpen, onToggleTools, onSignIn } = props;
  const i18n = useI18n();
  const { t } = i18n;
  if (!info.enabled) return <p className="ext-status">{t("connectors.status.off")}</p>;
  const { status } = info;
  switch (status.state) {
    case "idle":
      return (
        <p className="ext-status">
          <span className="status-dot" />
          {t("connectors.status.idle")}
        </p>
      );
    case "connecting":
    case "authorizing":
      return (
        <p className="ext-status">
          <LoaderCircle size={12} className="spin" />
          {status.state === "authorizing" ? t("connectors.status.authorizing") : t("connectors.status.connecting")}
        </p>
      );
    case "connected":
      return (
        <>
          <button type="button" className="ext-status ok disclosure" aria-expanded={toolsOpen} onClick={onToggleTools}>
            <span className="status-dot ok" />
            {i18n.tn("connectors.status.connected", status.tools.length)}
            {status.tools.length > 0 && <ChevronRight size={13} className="disclosure-icon" />}
          </button>
          {toolsOpen && (
            <ul className="ext-tools">
              {status.tools.map((tool) => (
                <li key={tool.name}>
                  <span className="ext-tool-name mono">{tool.name}</span>
                  {tool.readOnly && <span className="ext-badge subtle">{t("connectors.readOnly")}</span>}
                  {tool.description && <span className="ext-tool-description">{tool.description}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      );
    case "error":
      return (
        <>
          <p className="ext-status bad">
            <span className="status-dot bad" />
            {status.code === "auth" ? t("connectors.status.auth") : status.code === "timeout" ? t("connectors.status.timeout") : t("connectors.status.error")}
            {status.code === "auth" && info.transport !== "stdio" && (
              <button type="button" className="button small sign-in" onClick={onSignIn}>
                {t("connectors.signIn")}
              </button>
            )}
          </p>
          {status.detail && <pre className="ext-error">{status.detail}</pre>}
        </>
      );
  }
}

const SECRET_KEYS: Record<"stdio" | "remote", string> = { stdio: "API_KEY", remote: "Authorization" };

function ConnectorForm(props: { initial: ConnectorInfo | null; onClose(): void; onSaved(list: ConnectorInfo[], name: string): void }) {
  const { initial, onClose, onSaved } = props;
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [transport, setTransport] = useState<ConnectorTransport>(initial?.transport ?? "stdio");
  const [commandLine, setCommandLine] = useState(initial?.command ? joinCommandLine([initial.command, ...initial.args]) : "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [env, setEnv] = useState<SecretRow[]>(() => (initial?.envNames ?? []).map((key) => ({ key, value: "", saved: true })));
  const [headers, setHeaders] = useState<SecretRow[]>(() => (initial?.headerNames ?? []).map((key) => ({ key, value: "", saved: true })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stdio = transport === "stdio";
  const canSave = name.trim() !== "" && (stdio ? commandLine.trim() !== "" : url.trim() !== "");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    const [command = null, ...args] = splitCommandLine(commandLine);
    const input: ConnectorInput = {
      name: name.trim(),
      transport,
      command: stdio ? command : null,
      args: stdio ? args : [],
      url: stdio ? null : url.trim(),
      env: stdio ? rowsToRecord(env) : {},
      headers: stdio ? {} : rowsToRecord(headers),
    };
    setSaving(true);
    setError(null);
    try {
      onSaved(await neobot.saveConnector(input, initial?.id ?? null), input.name);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog title={initial ? t("connectorForm.titleEdit", { name: initial.name }) : t("connectorForm.titleNew")} onClose={onClose}>
      <form className="dialog-form" onSubmit={(e) => void submit(e)}>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <label className="field">
          <span className="field-label">{t("connectorForm.name")}</span>
          <input className="input" value={name} maxLength={64} spellCheck={false} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="field">
          <span className="field-label">{t("connectorForm.type")}</span>
          <Segmented<ConnectorTransport>
            value={transport}
            options={(["stdio", "http", "sse"] as const).map((value) => ({ value, label: t(`connectorForm.type.${value}`) }))}
            onChange={setTransport}
          />
        </div>
        {stdio ? (
          <label className="field">
            <span className="field-label">{t("connectorForm.command")}</span>
            <input
              className="input mono"
              value={commandLine}
              spellCheck={false}
              placeholder="npx -y @modelcontextprotocol/server-filesystem ~/Documents"
              onChange={(e) => setCommandLine(e.target.value)}
            />
            <span className="field-hint">{t("connectorForm.commandHint")}</span>
          </label>
        ) : (
          <label className="field">
            <span className="field-label">{t("connectorForm.url")}</span>
            <input className="input mono" value={url} spellCheck={false} placeholder="https://example.com/mcp" onChange={(e) => setUrl(e.target.value)} />
            <span className="field-hint">{t("connectorForm.urlHint")}</span>
          </label>
        )}
        <SecretRows
          label={stdio ? t("connectorForm.env") : t("connectorForm.headers")}
          keyLabel={stdio ? t("connectorForm.envKey") : t("connectorForm.headerKey")}
          rows={stdio ? env : headers}
          keyPlaceholder={SECRET_KEYS[stdio ? "stdio" : "remote"]}
          onChange={stdio ? setEnv : setHeaders}
        />
        <div className="dialog-actions">
          <button type="button" className="button ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="button primary" disabled={!canSave || saving}>
            {saving && <LoaderCircle size={14} className="spin" />}
            {saving ? t("connectorForm.saving") : t("common.save")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function SecretRows(props: { label: string; keyLabel: string; rows: SecretRow[]; keyPlaceholder: string; onChange(rows: SecretRow[]): void }) {
  const { label, keyLabel, rows, keyPlaceholder, onChange } = props;
  const { t } = useI18n();
  const update = (index: number, patch: Partial<SecretRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {rows.map((row, index) => (
        <div key={index} className="secret-row">
          <input
            className="input mono"
            aria-label={keyLabel}
            placeholder={keyPlaceholder}
            value={row.key}
            spellCheck={false}
            onChange={(e) => update(index, { key: e.target.value, saved: false })}
          />
          <input
            className="input mono"
            type="password"
            autoComplete="off"
            aria-label={t("connectorForm.value")}
            placeholder={row.saved ? t("connectorForm.keep") : t("connectorForm.value")}
            value={row.value}
            onChange={(e) => update(index, { value: e.target.value })}
          />
          <button
            type="button"
            className="icon-button small"
            aria-label={t("connectorForm.removeRow", { name: row.key || keyLabel })}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="link-button add-row" onClick={() => onChange([...rows, { key: "", value: "", saved: false }])}>
        <Plus size={13} />
        {t("connectorForm.addRow")}
      </button>
      <span className="field-hint">{t("connectorForm.secretHint")}</span>
    </div>
  );
}

const IMPORT_EXAMPLE = `{
  "mcpServers": {
    "filesystem": {
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "~/Documents"]
    }
  }
}`;

function ImportDialog({ onClose, onDone }: { onClose(): void; onDone(list: ConnectorInfo[]): void }) {
  const { t } = useI18n();
  const [json, setJson] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await neobot.importConnectors(json));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={t("connectorImport.title")} onClose={onClose}>
      <form className="dialog-form" onSubmit={(e) => void submit(e)}>
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <p className="field-hint">{t("connectorImport.hint")}</p>
        <textarea
          className="input textarea mono"
          rows={10}
          spellCheck={false}
          autoFocus
          placeholder={IMPORT_EXAMPLE}
          aria-label={t("connectorImport.title")}
          value={json}
          onChange={(e) => setJson(e.target.value)}
        />
        <div className="dialog-actions">
          <button type="button" className="button ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="button primary" disabled={json.trim() === "" || busy}>
            {busy && <LoaderCircle size={14} className="spin" />}
            {t("connectorImport.submit")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function PluginsTab({ onError, onToast }: { onError(err: unknown): void; onToast: Toast }) {
  const i18n = useI18n();
  const { t } = i18n;
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    neobot.listPlugins().then(setPlugins, onError);
  }, [onError]);

  return (
    <>
      <p className="customize-hint">{t("plugins.hint")}</p>
      <div className="customize-actions">
        <button type="button" className="button small" onClick={() => setInstalling(true)}>
          <Plus size={14} />
          {t("plugins.install")}
        </button>
        <button type="button" className="button small ghost" onClick={() => void neobot.openDataFolder("plugins").catch(onError)}>
          <FolderOpen size={14} />
          {t("plugins.openFolder")}
        </button>
      </div>
      <List items={plugins} empty={t("plugins.empty")}>
        {(plugin) => {
          const meta = [
            plugin.skills.length > 0 ? i18n.tn("plugins.skills", plugin.skills.length) : null,
            plugin.connectors.length > 0 ? i18n.tn("plugins.connectors", plugin.connectors.length) : null,
            plugin.author ? t("plugins.by", { author: plugin.author }) : null,
          ].filter((part) => part !== null);
          const unsupported = plugin.unsupported.map((part) => t(`plugins.part.${part}` as MessageKey)).join(i18n.locale === "zh-CN" ? "、" : ", ");
          return (
            <article key={plugin.name} className={`ext-card ${plugin.enabled ? "" : "off"}`}>
              <span className="ext-icon">
                <Package size={17} />
              </span>
              <div className="ext-main">
                <div className="ext-title-row">
                  <h3 className="ext-name">{plugin.name}</h3>
                  {plugin.version && <span className="ext-badge subtle">v{plugin.version}</span>}
                </div>
                {plugin.description && <p className="ext-description">{plugin.description}</p>}
                {meta.length > 0 && <p className="ext-status">{meta.join(" · ")}</p>}
                {plugin.unsupported.length > 0 && <p className="ext-note">{t("plugins.unsupported", { parts: unsupported })}</p>}
                {plugin.problem && <p className="ext-problem">{plugin.problem}</p>}
                <p className="ext-meta mono" title={plugin.source}>
                  {plugin.source}
                </p>
              </div>
              <div className="ext-controls">
                <Switch
                  checked={plugin.enabled}
                  label={plugin.name}
                  onChange={(on) => void neobot.setPluginEnabled(plugin.name, on).then(setPlugins, onError)}
                />
                <CardMenu
                  name={plugin.name}
                  items={[
                    { label: t("customize.reveal", { app: t(fileManagerKey()) }), onSelect: () => neobot.revealExtension(plugin.path).catch(onError) },
                    {
                      label: t("plugins.uninstall"),
                      danger: true,
                      onSelect: () => {
                        if (window.confirm(t("plugins.uninstallConfirm", { name: plugin.name }))) {
                          void neobot.removePlugin(plugin.name).then(setPlugins, onError);
                        }
                      },
                    },
                  ]}
                />
              </div>
            </article>
          );
        }}
      </List>
      {installing && (
        <InstallPluginDialog
          onClose={() => setInstalling(false)}
          onInstalled={(list) => {
            setInstalling(false);
            setPlugins(list);
            onToast(t("plugins.installed"));
          }}
        />
      )}
    </>
  );
}

function InstallPluginDialog({ onClose, onInstalled }: { onClose(): void; onInstalled(list: PluginInfo[]): void }) {
  const { t } = useI18n();
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function install(from: string) {
    setBusy(true);
    setError(null);
    try {
      onInstalled(await neobot.installPlugin(from));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function chooseFolder() {
    const dir = await neobot.chooseFolder({ defaultPath: null, title: t("dialog.choosePlugin"), buttonLabel: t("dialog.choose"), workspace: false });
    if (dir) await install(dir);
  }

  return (
    <Dialog title={t("pluginInstall.title")} onClose={onClose}>
      <form
        className="dialog-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (source.trim() !== "") void install(source.trim());
        }}
      >
        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}
        <label className="field">
          <span className="field-label">{t("pluginInstall.source")}</span>
          <input
            className="input mono"
            value={source}
            spellCheck={false}
            autoFocus
            disabled={busy}
            placeholder={t("pluginInstall.placeholder")}
            onChange={(e) => setSource(e.target.value)}
          />
        </label>
        <div className="dialog-or">
          <span>{t("pluginInstall.or")}</span>
          <button type="button" className="button small" disabled={busy} onClick={() => void chooseFolder()}>
            <FolderPlus size={14} />
            {t("pluginInstall.folder")}
          </button>
        </div>
        <p className="dialog-warning">
          <ShieldAlert size={15} />
          {t("pluginInstall.warning")}
        </p>
        <div className="dialog-actions">
          <button type="button" className="button ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="button primary" disabled={source.trim() === "" || busy}>
            {busy && <LoaderCircle size={14} className="spin" />}
            {busy ? t("pluginInstall.installing") : t("pluginInstall.submit")}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function List<T>({ items, empty, children }: { items: T[] | null; empty: string; children(item: T): ReactNode }) {
  const { t } = useI18n();
  if (items === null) return <p className="customize-empty">{t("customize.loading")}</p>;
  if (items.length === 0) return <p className="customize-empty">{empty}</p>;
  return <div className="ext-list">{items.map(children)}</div>;
}

export function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange(checked: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" onClick={() => onChange(!checked)}>
      <span className="switch-thumb" />
    </button>
  );
}

interface MenuEntry {
  label: string;
  danger?: boolean;
  onSelect(): void;
}

function CardMenu({ name, items }: { name: string; items: MenuEntry[] }) {
  const { t } = useI18n();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setAt(null), []);
  const label = t("customize.more", { name });
  if (items.length === 0) return null;
  return (
    <>
      <button
        type="button"
        className={`icon-button small ${at ? "pressed" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: box.right - 200, y: box.bottom + 6 });
        }}
      >
        <MoreHorizontal size={16} />
      </button>
      {at && (
        <Popover at={at} onClose={close} label={label}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={`menu-item ${item.danger ? "danger" : ""}`}
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              <span className="menu-item-label">{item.label}</span>
            </button>
          ))}
        </Popover>
      )}
    </>
  );
}

