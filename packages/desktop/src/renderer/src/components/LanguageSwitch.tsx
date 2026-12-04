import type { Language } from "@neobot/protocol";
import { Languages } from "lucide-react";
import { LANGUAGE_NAMES, resolveLocale, useI18n } from "../i18n";
import { Menu } from "./Menu";

/** A compact language menu for screens without Settings, such as first start. */
export function LanguageSwitch({ value, onChange }: { value: Language; onChange(language: Language): void }) {
  const { t } = useI18n();
  const current = LANGUAGE_NAMES[resolveLocale(value)];
  return (
    <Menu<Language>
      label={t("settings.language")}
      align="end"
      placement="below"
      options={[
        { value: "system", label: t("settings.language.system") },
        { value: "en", label: LANGUAGE_NAMES.en },
        { value: "zh-CN", label: LANGUAGE_NAMES["zh-CN"] },
      ]}
      selected={value}
      onSelect={onChange}
      trigger={({ open, toggle }) => (
        <button type="button" className={`chip ${open ? "open" : ""}`} onClick={toggle} aria-haspopup="menu">
          <Languages size={14} />
          <span className="chip-text">{current}</span>
        </button>
      )}
    />
  );
}
