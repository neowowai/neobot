import type { Language } from "@neobot/protocol";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import en, { type Catalog, type MessageKey } from "./en";
import zhCN from "./zh-CN";

export type Locale = "en" | "zh-CN";
export type { MessageKey };

const CATALOGS: Record<Locale, Catalog> = { en, "zh-CN": zhCN };

export const LANGUAGE_NAMES: Record<Exclude<Language, "system">, string> = { en: "English", "zh-CN": "简体中文" };

export function resolveLocale(language: Language): Locale {
  if (language !== "system") return language;
  return navigator.language.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

type Params = Record<string, string | number>;

export interface I18n {
  locale: Locale;
  t(key: MessageKey, params?: Params): string;
  /** Picks `<key>_one` or `<key>_other` by `count`, which is also passed as `{count}`. */
  tn(key: string, count: number, params?: Params): string;
  /** Today / Yesterday / Previous 7 days / Older. */
  dayGroup(iso: string, now?: Date): string;
}

export function createI18n(locale: Locale): I18n {
  const catalog = CATALOGS[locale];
  const format = (text: string, params?: Params) =>
    params ? text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match)) : text;
  const t = (key: MessageKey, params?: Params) => format(catalog[key] ?? en[key] ?? key, params);
  return {
    locale,
    t,
    tn: (key, count, params) => {
      const form = (count === 1 ? `${key}_one` : `${key}_other`) as MessageKey;
      return t(form, { count, ...params });
    },
    dayGroup: (iso, now = new Date()) => {
      const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      const days = Math.round((day(now) - day(new Date(iso))) / 86_400_000);
      if (days <= 0) return t("time.today");
      if (days === 1) return t("time.yesterday");
      if (days < 7) return t("time.week");
      return t("time.older");
    },
  };
}

const I18nContext = createContext<I18n>(createI18n("en"));

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo(() => createI18n(locale), [locale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  return useContext(I18nContext);
}
