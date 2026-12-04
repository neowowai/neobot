import type { KeyStatus, Language, ProviderId, Settings } from "@neobot/protocol";
import { Lock } from "lucide-react";
import { useState } from "react";
import { useI18n } from "../i18n";
import { PROVIDERS, providerKey } from "../options";
import { KeyForm } from "./KeyForm";
import { LanguageSwitch } from "./LanguageSwitch";
import { Logo } from "./Logo";

interface OnboardingProps {
  settings: Settings;
  onLanguage(language: Language): void;
  onDone(status: KeyStatus, settings: Settings): void;
}

export function Onboarding({ settings, onLanguage, onDone }: OnboardingProps) {
  const { t } = useI18n();
  const [provider, setProvider] = useState<ProviderId>(settings.provider);
  return (
    <div className="onboarding">
      <div className="onboarding-top drag">
        <span className="spacer" />
        <LanguageSwitch value={settings.language} onChange={onLanguage} />
      </div>
      <main className="onboarding-body">
        <Logo size={44} />
        <h1 className="display">{t("onboarding.title")}</h1>
        <p className="lede">{t("onboarding.lede")}</p>

        <div className="onboarding-card">
          <div className="field-label">{t("onboarding.chooseProvider")}</div>
          <div className="provider-cards" role="radiogroup" aria-label={t("onboarding.chooseProvider")}>
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={provider === p.id}
                className={`provider-card ${provider === p.id ? "selected" : ""}`}
                onClick={() => setProvider(p.id)}
              >
                <span className="provider-card-name">{t(providerKey(p.id, "name"))}</span>
                <span className="provider-card-description">{t(providerKey(p.id, "description"))}</span>
              </button>
            ))}
          </div>
          <KeyForm
            key={provider}
            provider={provider}
            settings={settings}
            submitLabel={t("onboarding.continue")}
            onSaved={onDone}
            autoFocus
          />
        </div>
        <p className="privacy-note">
          <Lock size={13} />
          <span>{t("onboarding.privacy")}</span>
        </p>
      </main>
    </div>
  );
}
