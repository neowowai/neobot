import type { Effort, PermissionMode, ProviderId } from "@neobot/protocol";
import type { MessageKey } from "./i18n";

export interface ProviderInfo {
  id: ProviderId;
  keyPlaceholder: string;
  keysURL: string | null;
  baseURLRequired: boolean;
  baseURLPlaceholder: string;
  /** Whether the provider lists models we can offer after the key is checked. */
  listsModels: boolean;
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "anthropic",
    keyPlaceholder: "sk-ant-api03-…",
    keysURL: "https://console.anthropic.com/settings/keys",
    baseURLRequired: false,
    baseURLPlaceholder: "https://api.anthropic.com",
    listsModels: false,
  },
  {
    id: "openai",
    keyPlaceholder: "sk-…",
    keysURL: "https://platform.openai.com/api-keys",
    baseURLRequired: false,
    baseURLPlaceholder: "https://api.openai.com/v1",
    listsModels: true,
  },
  {
    id: "openai-compatible",
    keyPlaceholder: "sk-…",
    keysURL: null,
    baseURLRequired: true,
    baseURLPlaceholder: "https://api.example.com/v1",
    listsModels: true,
  },
];

export function providerInfo(id: ProviderId): ProviderInfo {
  return PROVIDERS.find((p) => p.id === id) ?? (PROVIDERS[0] as ProviderInfo);
}

export function providerKey(id: ProviderId, field: "name" | "description" | "keysLink" | "baseURLHint"): MessageKey {
  return `provider.${id}.${field}`;
}

export const ANTHROPIC_MODELS: { id: string; label: string }[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
];

export function modelLabel(model: string): string {
  return ANTHROPIC_MODELS.find((m) => m.id === model)?.label ?? model;
}

export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh", "max"];
export const PERMISSION_MODES: PermissionMode[] = ["plan", "ask", "accept-edits", "bypass"];
