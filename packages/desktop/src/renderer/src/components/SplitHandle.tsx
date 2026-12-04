import { type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, useEffect, useState } from "react";
import { useI18n } from "../i18n";

const MIN_LIST = 160;
const MIN_REST = 240;
const KEY_STEP = 16;

/**
 * The width of a two-pane panel's list column, remembered under `key`. Null means the
 * stylesheet's default.
 */
export function useListWidth(key: string): [number | null, (width: number | null) => void] {
  const [width, setWidth] = useState<number | null>(() => {
    try {
      const saved = Number(localStorage.getItem(key));
      return saved > 0 ? saved : null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    try {
      if (width === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(Math.round(width)));
    } catch {
      // A convenience only; the default width comes back next time.
    }
  }, [key, width]);
  return [width, setWidth];
}

/** Which side of a two-pane panel its list column is on. */
export type ListSide = "start" | "end";

/** The list column's width as CSS, kept inside the bounds however wide the panel becomes. */
export function listWidthCSS(width: number | null): string {
  const chosen = width === null ? "max(200px, 34%)" : `${Math.round(width)}px`;
  return `clamp(${MIN_LIST}px, ${chosen}, calc(100% - ${MIN_REST}px))`;
}

/** The grid columns for a chosen width; null leaves the stylesheet's. */
export function splitStyle(width: number | null): CSSProperties | undefined {
  if (width === null) return undefined;
  return { gridTemplateColumns: `${listWidthCSS(width)} minmax(0, 1fr)` };
}

/**
 * A handle on the list column's inner edge: drag it or use the arrow keys to resize the
 * column, double-click it to go back to the default width.
 */
export function SplitHandle({ width, onWidth, side = "start" }: { width: number | null; onWidth(width: number | null): void; side?: ListSide }) {
  const { t } = useI18n();
  const outward = side === "start" ? 1 : -1;

  const bounds = (handle: HTMLElement) => {
    const split = handle.closest(".split, .files-split");
    const total = split?.getBoundingClientRect().width ?? Number.POSITIVE_INFINITY;
    return (value: number) => Math.max(MIN_LIST, Math.min(value, total - MIN_REST));
  };
  const current = (handle: HTMLElement) => width ?? handle.parentElement?.getBoundingClientRect().width ?? MIN_LIST;

  const startDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const handle = e.currentTarget;
    const clamp = bounds(handle);
    const startX = e.clientX;
    const startWidth = current(handle);
    const move = (ev: PointerEvent) => onWidth(clamp(startWidth + outward * (ev.clientX - startX)));
    const up = () => {
      document.body.classList.remove("resizing");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = outward * (e.key === "ArrowLeft" ? -KEY_STEP : e.key === "ArrowRight" ? KEY_STEP : 0);
    if (step === 0) return;
    e.preventDefault();
    onWidth(bounds(e.currentTarget)(current(e.currentTarget) + step));
  };

  return (
    <div
      className={`split-handle ${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={t("panel.resize")}
      title={t("panel.resize")}
      tabIndex={0}
      onPointerDown={startDrag}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={onKey}
    />
  );
}
