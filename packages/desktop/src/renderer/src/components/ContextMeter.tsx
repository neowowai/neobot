import type { Spending } from "@neobot/protocol";
import { useCallback, useState } from "react";
import { formatCost, formatTokens } from "../composer";
import { useI18n } from "../i18n";
import { Popover } from "./Popover";

const RADIUS = 6.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** How full the model's context is, as a ring; its menu says how full and offers to summarize now. */
export function ContextMeter({
  tokens,
  window: limit,
  spending,
  onCompact,
}: {
  tokens: number;
  window: number;
  /** What the task has used in all, shown under how full the context is. */
  spending?: Spending;
  onCompact?: () => void;
}) {
  const { t } = useI18n();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const close = useCallback(() => setAt(null), []);
  const percent = limit > 0 ? Math.min(100, Math.round((tokens / limit) * 100)) : 0;
  const label = t("context.label", { percent });
  return (
    <>
      <button
        type="button"
        className={`context-meter ${percent >= 80 ? "high" : ""} ${at ? "open" : ""}`}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        title={label}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt(at ? null : { x: box.left - 120, y: box.top - 8 });
        }}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
          <circle className="context-ring-track" cx="9" cy="9" r={RADIUS} />
          <circle
            className="context-ring-fill"
            cx="9"
            cy="9"
            r={RADIUS}
            strokeDasharray={`${(CIRCUMFERENCE * percent) / 100} ${CIRCUMFERENCE}`}
            transform="rotate(-90 9 9)"
          />
        </svg>
      </button>
      {at && (
        <Popover at={at} above onClose={close} label={label} className="context-popover">
          <div className="context-title">{label}</div>
          <div className="context-detail">{t("context.detail", { used: formatTokens(tokens), window: formatTokens(limit) })}</div>
          <p className="context-hint">{t("context.hint")}</p>
          {spending && (
            <div className="context-spending">
              <div className="context-title">{t("context.spending")}</div>
              <div className="context-detail">
                {t("context.spending.tokens", {
                  input: formatTokens(spending.usage.inputTokens + spending.usage.cacheReadTokens + spending.usage.cacheWriteTokens),
                  cached: formatTokens(spending.usage.cacheReadTokens),
                  output: formatTokens(spending.usage.outputTokens),
                })}
              </div>
              {spending.usd > 0 && (
                <div className="context-detail">
                  {t(spending.partial ? "context.spending.costPartial" : "context.spending.cost", { cost: formatCost(spending.usd) })}
                </div>
              )}
            </div>
          )}
          <button
            type="button"
            role="menuitem"
            className="button small"
            disabled={!onCompact}
            onClick={() => {
              close();
              onCompact?.();
            }}
          >
            {t("context.compact")}
          </button>
        </Popover>
      )}
    </>
  );
}
