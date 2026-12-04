import Anthropic from "@anthropic-ai/sdk";
import type { Effort, KeyCheck, ProviderId } from "@neobot/protocol";
import { AnthropicModel, anthropicContextWindow, anthropicPrice, checkAnthropicKey } from "./anthropic";
import { checkOpenAIKey, listOpenAIModels, OpenAIChatModel, OpenAIResponsesModel, openAIClient } from "./openai";
import type { ModelClient, ModelPrice } from "./types";

export interface Credentials {
  apiKey: string;
  baseURL: string | null;
  /** For the `gateway` provider: the client's fetch, which signs each request in. */
  fetch?: typeof fetch;
}

export interface ModelConfig extends Credentials {
  provider: ProviderId;
  model: string;
  effort: Effort;
}

export function createModelClient(config: ModelConfig): ModelClient {
  const { model, effort, apiKey, baseURL, fetch } = config;
  switch (config.provider) {
    case "anthropic":
      return new AnthropicModel({ model, effort, client: new Anthropic({ apiKey, baseURL: baseURL ?? undefined }) });
    case "openai":
      return new OpenAIResponsesModel({ model, effort, client: openAIClient({ apiKey, baseURL }) });
    case "openai-compatible":
      return new OpenAIChatModel({ model, effort, client: openAIClient({ apiKey, baseURL }) });
    case "gateway":
      if (!fetch) throw new Error("The model gateway is reached through the client's own fetch.");
      return new OpenAIChatModel({ model, effort, client: openAIClient({ apiKey, baseURL, fetch }) });
  }
}

/** What is known of a model before any client for it exists: how much it holds, and what it costs. */
export function modelFacts(provider: ProviderId, model: string): { contextWindow?: number; price?: ModelPrice } {
  return provider === "anthropic" ? { contextWindow: anthropicContextWindow(model), price: anthropicPrice(model) } : {};
}

export function checkProviderKey(provider: ProviderId, options: Credentials & { model: string }): Promise<KeyCheck> {
  return provider === "anthropic" ? checkAnthropicKey(options) : checkOpenAIKey({ ...options, provider });
}

export async function listProviderModels(provider: ProviderId, credentials: Credentials): Promise<string[]> {
  if (provider !== "anthropic") {
    return listOpenAIModels(openAIClient({ ...credentials, maxRetries: 1, timeout: 20_000 }), provider);
  }
  const client = new Anthropic({ apiKey: credentials.apiKey, baseURL: credentials.baseURL ?? undefined, maxRetries: 1 });
  const ids: string[] = [];
  for await (const model of client.models.list()) ids.push(model.id);
  return ids;
}

export const PROVIDER_NAMES: Record<ProviderId, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  "openai-compatible": "OpenAI-compatible service",
  gateway: "model gateway",
};
