import type { KeyCheck, KeyStatus, ProviderId, Settings } from "@neobot/protocol";
import { ChevronRight, CircleCheck, ExternalLink, LoaderCircle } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { type I18n, useI18n } from "../i18n";
import { type ProviderInfo, providerInfo, providerKey } from "../options";
import { errorMessage } from "../state";
import { neobot } from "../neobot";

interface KeyFormProps {
  provider: ProviderId;
  settings: Settings;
  submitLabel: string;
  /** Called after the key, endpoint and model are saved and the provider is made the one new tasks use. */
  onSaved(status: KeyStatus, settings: Settings): void;
  onCancel?(): void;
  autoFocus?: boolean;
}

type Phase =
  | { kind: "enter" }
  | { kind: "busy"; saving: boolean }
  | { kind: "failed"; message: string; canForce: boolean }
  | { kind: "pick"; models: string[]; note: string; noteOk: boolean };

/** The words for a key check result, in the window's language. */
export function describeCheck(i18n: I18n, check: KeyCheck): string {
  if (check.code === "ok") {
    const count = check.models?.length ?? 0;
    return count > 0 ? i18n.tn("check.okModels", count) : i18n.t("check.ok");
  }
  return i18n.t(`check.${check.code}`, { detail: check.detail ?? "" });
}

function looksLikeKey(key: string): boolean {
  return key.trim().length >= 8 && !/\s/.test(key.trim());
}

/**
 * Takes a provider's key (and endpoint), checks it against the API, lets the person pick a
 * model from what the key can use, then saves everything. Render it with `key={provider}`.
 */
export function KeyForm({ provider, settings, submitLabel, onSaved, onCancel, autoFocus }: KeyFormProps) {
  const i18n = useI18n();
  const { t } = i18n;
  const info = providerInfo(provider);
  const saved = settings.providers[provider];
  const [key, setKey] = useState("");
  const [baseURL, setBaseURL] = useState(saved.baseURL ?? "");
  const [advanced, setAdvanced] = useState(info.baseURLRequired || saved.baseURL !== null);
  const [model, setModel] = useState(saved.model);
  const [phase, setPhase] = useState<Phase>({ kind: "enter" });
  const listId = useId();

  const busy = phase.kind === "busy";

  async function check() {
    const wanted = baseURL.trim() === "" ? null : baseURL.trim();
    if (info.baseURLRequired && wanted === null) {
      setPhase({ kind: "failed", message: t("check.need_base_url"), canForce: false });
      return;
    }
    if (!looksLikeKey(key)) {
      setPhase({ kind: "failed", message: t("key.invalid"), canForce: false });
      return;
    }
    setPhase({ kind: "busy", saving: false });
    try {
      if (wanted !== saved.baseURL) {
        const next = await neobot.updateProvider(provider, { baseURL: wanted });
        setBaseURL(next.providers[provider].baseURL ?? "");
      }
      const result = await neobot.checkKey(provider, key);
      const models = result.models ?? [];
      if (!info.listsModels) {
        if (result.ok) await finish(model);
        else setPhase({ kind: "failed", message: describeCheck(i18n, result), canForce: true });
        return;
      }
      if (!result.ok && models.length === 0) {
        setPhase({ kind: "failed", message: describeCheck(i18n, result), canForce: true });
        return;
      }
      if (!models.includes(model)) setModel(models[0] ?? model);
      setPhase({ kind: "pick", models, note: describeCheck(i18n, result), noteOk: result.ok });
    } catch (err) {
      setPhase({ kind: "failed", message: errorMessage(err), canForce: false });
    }
  }

  async function finish(chosenModel: string) {
    setPhase({ kind: "busy", saving: true });
    try {
      const status = await neobot.saveKey(provider, key);
      if (chosenModel.trim() !== "" && chosenModel.trim() !== saved.model) {
        await neobot.updateProvider(provider, { model: chosenModel.trim() });
      }
      const next = await neobot.updateSettings({ provider });
      setKey("");
      onSaved(status, next);
    } catch (err) {
      setPhase({ kind: "failed", message: errorMessage(err), canForce: false });
    }
  }

  function forceSave() {
    if (info.listsModels) setPhase({ kind: "pick", models: [], note: t("key.notChecked"), noteOk: false });
    else void finish(model);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || key.trim() === "") return;
    if (phase.kind === "pick") {
      if (model.trim() !== "") void finish(model);
    } else {
      void check();
    }
  }

  const picking = phase.kind === "pick";
  const canSubmit = key.trim() !== "" && !busy && (!picking || model.trim() !== "");
  const keysLink = t(providerKey(provider, "keysLink"));
  return (
    <form className="key-form" onSubmit={submit}>
      {info.baseURLRequired && (
        <BaseURLField info={info} value={baseURL} onChange={setBaseURL} disabled={picking} autoFocus={autoFocus} />
      )}
      <label className="field">
        <span className="field-label">{t("key.apiKey")}</span>
        <input
          className="input mono"
          type="password"
          name="api-key"
          placeholder={info.keyPlaceholder}
          autoComplete="off"
          spellCheck={false}
          autoFocus={autoFocus && !info.baseURLRequired}
          disabled={picking}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            if (phase.kind === "failed") setPhase({ kind: "enter" });
          }}
        />
        {info.keysURL && keysLink && (
          <a className="field-link" href={info.keysURL} target="_blank" rel="noreferrer">
            {keysLink}
            <ExternalLink size={12} />
          </a>
        )}
      </label>

      {!info.baseURLRequired && (
        <>
          <button type="button" className="disclosure" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
            <ChevronRight size={14} className="disclosure-icon" />
            {t("key.customEndpoint")}
          </button>
          {advanced && <BaseURLField info={info} value={baseURL} onChange={setBaseURL} disabled={picking} />}
        </>
      )}

      {picking && (
        <>
          <p className={`check-result ${phase.noteOk ? "ok" : "bad"}`} role="status">
            {phase.noteOk && <CircleCheck size={15} />}
            {phase.note}
          </p>
          <label className="field">
            <span className="field-label">{t("key.model")}</span>
            <input
              className="input mono"
              name="model"
              list={listId}
              placeholder={t("key.modelPlaceholder")}
              spellCheck={false}
              autoFocus
              value={model}
              onChange={(e) => setModel(e.target.value)}
            />
            <datalist id={listId}>
              {phase.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            {phase.models.length > 0 && <span className="field-hint">{i18n.tn("key.modelsAvailable", phase.models.length)}</span>}
          </label>
        </>
      )}

      {phase.kind === "failed" && (
        <div className="form-error" role="alert">
          <span>{phase.message}</span>
          {phase.canForce && (
            <button type="button" className="link-button" onClick={forceSave}>
              {t("key.saveAnyway")}
            </button>
          )}
        </div>
      )}

      <div className="form-actions">
        {picking && (
          <button type="button" className="button" onClick={() => setPhase({ kind: "enter" })}>
            {t("common.back")}
          </button>
        )}
        {onCancel && !picking && (
          <button type="button" className="button" onClick={onCancel} disabled={busy}>
            {t("common.cancel")}
          </button>
        )}
        <button type="submit" className="button primary" disabled={!canSubmit}>
          {busy && <LoaderCircle size={14} className="spin" />}
          {phase.kind === "busy" ? t(phase.saving ? "key.saving" : "key.checking") : picking ? t("common.save") : submitLabel}
        </button>
      </div>
    </form>
  );
}

function BaseURLField(props: {
  info: ProviderInfo;
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  return (
    <label className="field">
      <span className="field-label">{t("key.baseURL")}</span>
      <input
        className="input mono"
        name="base-url"
        placeholder={props.info.baseURLPlaceholder}
        spellCheck={false}
        autoFocus={props.autoFocus}
        disabled={props.disabled}
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <span className="field-hint">{t(providerKey(props.info.id, "baseURLHint"))}</span>
    </label>
  );
}
