import { DEFAULT_EFFORT, type Effort } from "@neobot/protocol";
import { ChevronDown, ChevronLeft, ChevronRight, RotateCcw, Zap } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { type MessageKey, useI18n } from "../i18n";
import { EFFORTS } from "../options";
import { type MenuOption, MenuOptions, useDismiss } from "./Menu";

const FASTEST: Effort = "low";

export interface ModelPicker {
  options: MenuOption<string>[];
  selected: string | null;
  loading: boolean;
  onOpen(): void;
  onSelect(value: string): void;
  onSettings(): void;
  /** Said under the choices, such as what changing the model of a task under way involves. */
  note?: string;
}

interface ModelMenuProps {
  modelLabel: string;
  effort: Effort;
  onEffort(effort: Effort): void;
  /** Absent while the model cannot be changed; the effort still can. */
  picker?: ModelPicker;
}

/** The model button. It opens on how hard the model thinks, as a slider, under which the model's name leads to the list of models. */
export function ModelMenu({ modelLabel, effort, onEffort, picker }: ModelMenuProps) {
  const { t } = useI18n();
  const [view, setView] = useState<"effort" | "models" | null>(null);
  /** Follows the thumb while it is dragged; `effort` changes only once it is let go. */
  const [shown, setShown] = useState(effort);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setView(null), []);
  useDismiss(root, view !== null, close);
  useEffect(() => setShown(effort), [effort]);

  const name = (e: Effort) => t(`effort.${e}` as MessageKey);
  const choose = (e: Effort) => {
    setShown(e);
    if (e !== effort) onEffort(e);
  };
  const toggle = () => {
    if (view) return close();
    picker?.onOpen();
    setView("effort");
  };

  return (
    <div className="menu-root" ref={root}>
      <button type="button" className={`model-button ${view ? "open" : ""}`} onClick={toggle} aria-haspopup="dialog" aria-expanded={view !== null}>
        <span className="model-name">{modelLabel}</span>
        <span className="model-effort">{name(effort)}</span>
        <ChevronDown size={13} />
      </button>
      {view === "effort" && (
        <div className="menu menu-end menu-above effort-menu" role="dialog" aria-label={t("settings.effort")}>
          <div className="effort-head">
            <button
              type="button"
              className="icon-button small"
              aria-label={t("effort.fastest", { effort: name(FASTEST) })}
              title={t("effort.fastest", { effort: name(FASTEST) })}
              disabled={shown === FASTEST}
              onClick={() => choose(FASTEST)}
            >
              <Zap size={15} />
            </button>
            <div className="effort-title">
              <div className="effort-name">{name(shown)}</div>
              {picker ? (
                <button type="button" className="effort-model" title={t("composer.changeModel")} onClick={() => setView("models")}>
                  <span className="model-name">{modelLabel}</span>
                  <ChevronRight size={13} />
                </button>
              ) : (
                <span className="effort-model" title={t("composer.modelFixed")}>
                  <span className="model-name">{modelLabel}</span>
                </span>
              )}
            </div>
            <button
              type="button"
              className="icon-button small"
              aria-label={t("effort.reset", { effort: name(DEFAULT_EFFORT) })}
              title={t("effort.reset", { effort: name(DEFAULT_EFFORT) })}
              disabled={shown === DEFAULT_EFFORT}
              onClick={() => choose(DEFAULT_EFFORT)}
            >
              <RotateCcw size={14} />
            </button>
          </div>
          <EffortSlider value={shown} label={t("settings.effort")} valueText={name} onInput={setShown} onCommit={choose} />
        </div>
      )}
      {view === "models" && picker && (
        <div className="menu menu-end menu-above" role="menu" aria-label={t("key.model")}>
          <div className="model-menu-head">
            <button type="button" className="icon-button small" aria-label={t("common.back")} title={t("common.back")} onClick={() => setView("effort")}>
              <ChevronLeft size={15} />
            </button>
            <span>{t("key.model")}</span>
          </div>
          <MenuOptions
            options={picker.options}
            selected={picker.selected}
            placeholder={picker.loading ? t("composer.loadingModels") : undefined}
            onSelect={(value) => {
              close();
              picker.onSelect(value);
            }}
          />
          <div className="menu-footer">
            {picker.note && <p className="menu-note">{picker.note}</p>}
            <button
              type="button"
              className="menu-item menu-link"
              onClick={() => {
                close();
                picker.onSettings();
              }}
            >
              {t("composer.modelSettings")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface EffortSliderProps {
  value: Effort;
  label: string;
  valueText(effort: Effort): string;
  onInput(effort: Effort): void;
  onCommit(effort: Effort): void;
}

/** The efforts as stops on a track, the ones up to the thumb filled. */
function EffortSlider({ value, label, valueText, onInput, onCommit }: EffortSliderProps) {
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef(onCommit);
  commit.current = onCommit;
  // React 19's onChange is the DOM `input` event, sent at every stop of a drag; `change` is sent once, when the thumb is let go.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onChange = () => commit.current(EFFORTS[Number(el.value)] ?? DEFAULT_EFFORT);
    el.addEventListener("change", onChange);
    return () => el.removeEventListener("change", onChange);
  }, []);

  const at = EFFORTS.indexOf(value);
  const last = EFFORTS.length - 1;
  return (
    <div className="effort-slider" style={{ "--at": at / last } as CSSProperties}>
      <div className="effort-track" aria-hidden="true">
        <div className="effort-fill" />
        {EFFORTS.map((e, i) =>
          i === at ? null : <span key={e} className={`effort-stop ${i < at ? "passed" : ""}`} style={{ "--stop": i / last } as CSSProperties} />,
        )}
      </div>
      <input
        ref={input}
        type="range"
        min={0}
        max={last}
        step={1}
        value={at}
        aria-label={label}
        aria-valuetext={valueText(value)}
        onChange={(e) => onInput(EFFORTS[Number(e.target.value)] ?? value)}
      />
    </div>
  );
}
