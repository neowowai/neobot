import type { Language, Theme } from "@neobot/protocol";
import { ChevronsUpDown, FolderOpen, KeyRound, Languages, Settings2, SunMoon } from "lucide-react";
import { useCallback, useState } from "react";
import { LANGUAGE_NAMES, useI18n } from "../i18n";
import { ChoiceRow } from "./ChoiceRow";
import { Popover } from "./Popover";

interface AccountMenuProps {
  userName: string;
  /** The provider and model new tasks use. */
  detail: string;
  version: string;
  language: Language;
  theme: Theme;
  onLanguage(language: Language): void;
  onTheme(theme: Theme): void;
  onSettings(section: "general" | "models"): void;
  onDataFolder(): void;
}

/** Who is using NeoBot, at the bottom of the sidebar, opening a menu of settings and preferences. */
export function AccountMenu(props: AccountMenuProps) {
  const { userName, detail, version, language, theme, onLanguage, onTheme, onSettings, onDataFolder } = props;
  const { t } = useI18n();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [submenu, setSubmenu] = useState<"language" | "theme" | null>(null);
  const close = useCallback(() => {
    setAt(null);
    setSubmenu(null);
  }, []);
  const act = (run: () => void) => () => {
    close();
    run();
  };
  const initial = Array.from(userName.trim())[0]?.toUpperCase() ?? "?";

  return (
    <>
      <button
        type="button"
        className="account-button"
        aria-haspopup="menu"
        aria-expanded={at !== null}
        aria-label={t("account.menu", { name: userName })}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          if (at) close();
          else setAt({ x: box.left, y: box.top - 6 });
        }}
      >
        <span className="avatar" aria-hidden="true">
          {initial}
        </span>
        <span className="account-text">
          <span className="account-name">{userName}</span>
          <span className="account-detail">{detail}</span>
        </span>
        <ChevronsUpDown size={14} />
      </button>
      {at && (
        <Popover at={at} above onClose={close} label={t("account.menu", { name: userName })} className="account-menu">
          <button type="button" role="menuitem" className="menu-item" onMouseEnter={() => setSubmenu(null)} onClick={act(() => onSettings("general"))}>
            <Settings2 size={15} />
            <span className="menu-item-label">{t("sidebar.settings")}</span>
            <kbd className="menu-shortcut">⌘,</kbd>
          </button>
          <button type="button" role="menuitem" className="menu-item" onMouseEnter={() => setSubmenu(null)} onClick={act(() => onSettings("models"))}>
            <KeyRound size={15} />
            <span className="menu-item-label">{t("account.models")}</span>
          </button>
          <div className="menu-divider" onMouseEnter={() => setSubmenu(null)} />
          <ChoiceRow
            label={t("settings.language")}
            icon={<Languages size={15} />}
            up
            open={submenu === "language"}
            onOpen={(open) => setSubmenu(open ? "language" : null)}
            onPicked={close}
            choices={(["system", "en", "zh-CN"] as const).map((value) => ({
              label: value === "system" ? t("settings.language.system") : LANGUAGE_NAMES[value],
              selected: language === value,
              pick: () => onLanguage(value),
            }))}
          />
          <ChoiceRow
            label={t("settings.theme")}
            icon={<SunMoon size={15} />}
            up
            open={submenu === "theme"}
            onOpen={(open) => setSubmenu(open ? "theme" : null)}
            onPicked={close}
            choices={(["system", "light", "dark"] as const).map((value) => ({
              label: t(`settings.theme.${value}`),
              selected: theme === value,
              pick: () => onTheme(value),
            }))}
          />
          <div className="menu-divider" onMouseEnter={() => setSubmenu(null)} />
          <button type="button" role="menuitem" className="menu-item" onMouseEnter={() => setSubmenu(null)} onClick={act(onDataFolder)}>
            <FolderOpen size={15} />
            <span className="menu-item-label">{t("account.dataFolder")}</span>
          </button>
          <div className="menu-divider" onMouseEnter={() => setSubmenu(null)} />
          <p className="menu-note" onMouseEnter={() => setSubmenu(null)}>
            {t("account.version", { version })}
          </p>
        </Popover>
      )}
    </>
  );
}
