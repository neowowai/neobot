import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { DEFAULT_EFFORT, DEFAULT_SIDEBAR, type Project, type ProviderId, type ProviderSettings, type Settings, type SidebarSettings } from "@neobot/protocol";
import { z } from "zod";
import { DEFAULT_MODEL } from "./model/anthropic";
import { normalizeOpenAIBaseURL } from "./model/openai";
import { MAX_PROJECT_NAME, MAX_PROJECTS } from "./projects";
import { DEFAULT_WEB_SEARCH } from "./web";

const baseURL = z.url({ protocol: /^https?$/ }).nullable();
const contextWindow = z.number().int().min(1_000).max(100_000_000).nullable();
const providerSchema = z.strictObject({ model: z.string().trim(), baseURL, contextWindow });
const sidebarSchema = z.strictObject({
  groupBy: z.enum(["folder", "date", "none"]),
  sortBy: z.enum(["updated", "created"]),
  limit: z.union([z.literal(5), z.literal(10), z.literal(20), z.null()]),
  sections: z
    .array(z.strictObject({ id: z.string().min(1), name: z.string().trim().min(1).max(80), sessionIds: z.array(z.string()) }))
    .max(100),
});

const projectSchema = z.strictObject({
  path: z.string().min(1),
  name: z.string().trim().min(1).max(MAX_PROJECT_NAME).nullable(),
  openedAt: z.iso.datetime(),
  hidden: z.boolean(),
});

const webSearchSchema = z.strictObject({ engine: z.enum(["duckduckgo", "searxng"]), url: baseURL });

const strictSchema = z.strictObject({
  provider: z.enum(["anthropic", "openai", "openai-compatible", "gateway"]),
  providers: z.strictObject({
    anthropic: providerSchema,
    openai: providerSchema,
    "openai-compatible": providerSchema,
    gateway: providerSchema,
  }),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]),
  permissionMode: z.enum(["ask", "accept-edits", "bypass", "plan"]),
  lastWorkspace: z.string().nullable(),
  projects: z.array(projectSchema).max(MAX_PROJECTS),
  language: z.enum(["system", "en", "zh-CN"]),
  theme: z.enum(["system", "light", "dark"]),
  sidebar: sidebarSchema,
  browserControl: z.boolean(),
  computerControl: z.boolean(),
  sandbox: z.boolean(),
  webSearch: webSearchSchema,
  notifications: z.boolean(),
  memory: z.boolean(),
});

const DEFAULT_PROVIDERS: Record<ProviderId, ProviderSettings> = {
  anthropic: { model: DEFAULT_MODEL, baseURL: null, contextWindow: null },
  openai: { model: "", baseURL: null, contextWindow: null },
  "openai-compatible": { model: "", baseURL: null, contextWindow: null },
  // Its address is the client's (HostService's `gateway` option), never a setting.
  gateway: { model: "", baseURL: null, contextWindow: null },
};

export const DEFAULT_SETTINGS: Settings = {
  provider: "anthropic",
  providers: DEFAULT_PROVIDERS,
  effort: DEFAULT_EFFORT,
  permissionMode: "ask",
  lastWorkspace: null,
  projects: [],
  language: "system",
  theme: "system",
  sidebar: DEFAULT_SIDEBAR,
  browserControl: true,
  computerControl: false,
  sandbox: true,
  webSearch: DEFAULT_WEB_SEARCH,
  notifications: true,
  memory: true,
};

/** Settings in `<data dir>/settings.json`. A field that is missing or invalid falls back to its default. */
export class SettingsStore {
  readonly file: string;
  private current: Settings | null = null;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "settings.json");
  }

  async get(): Promise<Settings> {
    if (!this.current) {
      const text = await readFile(this.file, "utf8").catch((err: NodeJS.ErrnoException) => {
        if (err.code === "ENOENT") return "{}";
        throw err;
      });
      this.current = fromDisk(parseObject(text));
    }
    return structuredClone(this.current);
  }

  async update(patch: Partial<Settings>): Promise<Settings> {
    return this.save({ ...(await this.get()), ...patch });
  }

  async updateProvider(provider: ProviderId, patch: Partial<ProviderSettings>): Promise<Settings> {
    const settings = await this.get();
    const current = settings.providers[provider];
    if (!current) throw new Error(`Unknown provider ${String(provider)}.`);
    const next = { ...current, ...patch };
    if (typeof next.baseURL === "string") next.baseURL = next.baseURL.trim().replace(/\/+$/, "") || null;
    if (provider !== "anthropic" && next.baseURL !== null && URL.canParse(next.baseURL)) {
      next.baseURL = normalizeOpenAIBaseURL(next.baseURL);
    }
    return this.save({ ...settings, providers: { ...settings.providers, [provider]: next } });
  }

  private async save(next: Settings): Promise<Settings> {
    const checked = strictSchema.safeParse(next);
    if (!checked.success) throw new Error(`Invalid settings: ${z.prettifyError(checked.error)}`);
    await mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(checked.data, null, 2)}\n`);
    await rename(temp, this.file);
    this.current = checked.data;
    return structuredClone(checked.data);
  }
}

/** The file may be hand-edited or written by an older version, so each field is read on its own. */
function fromDisk(raw: Record<string, unknown>): Settings {
  const savedProviders = (raw.providers ?? {}) as Record<string, unknown>;
  const providers = { ...DEFAULT_PROVIDERS };
  for (const id of Object.keys(DEFAULT_PROVIDERS) as ProviderId[]) {
    const saved = (savedProviders[id] ?? {}) as Record<string, unknown>;
    providers[id] = {
      model: pick(z.string().trim(), saved.model, DEFAULT_PROVIDERS[id].model),
      baseURL: pick(baseURL, saved.baseURL, null),
      contextWindow: pick(contextWindow, saved.contextWindow, null),
    };
  }
  // Settings written before there were several providers kept Anthropic's at the top level.
  if (raw.providers === undefined) {
    providers.anthropic = {
      model: pick(z.string().trim().min(1), raw.model, DEFAULT_MODEL),
      baseURL: pick(baseURL, raw.anthropicBaseURL, null),
      contextWindow: null,
    };
  }
  return {
    provider: pick(strictSchema.shape.provider, raw.provider, "anthropic"),
    providers,
    effort: pick(strictSchema.shape.effort, raw.effort, DEFAULT_EFFORT),
    permissionMode: pick(strictSchema.shape.permissionMode, raw.permissionMode, "ask"),
    lastWorkspace: pick(z.string().nullable(), raw.lastWorkspace, null),
    projects: projectsFromDisk(raw.projects),
    language: pick(strictSchema.shape.language, raw.language, "system"),
    theme: pick(strictSchema.shape.theme, raw.theme, "system"),
    sidebar: sidebarFromDisk((raw.sidebar ?? {}) as Record<string, unknown>),
    browserControl: pick(z.boolean(), raw.browserControl, true),
    computerControl: pick(z.boolean(), raw.computerControl, false),
    sandbox: pick(z.boolean(), raw.sandbox, true),
    webSearch: pick(webSearchSchema, raw.webSearch, DEFAULT_WEB_SEARCH),
    notifications: pick(z.boolean(), raw.notifications, true),
    memory: pick(z.boolean(), raw.memory, true),
  };
}

function sidebarFromDisk(raw: Record<string, unknown>): SidebarSettings {
  const { shape } = sidebarSchema;
  return {
    groupBy: pick(shape.groupBy, raw.groupBy, DEFAULT_SIDEBAR.groupBy),
    sortBy: pick(shape.sortBy, raw.sortBy, DEFAULT_SIDEBAR.sortBy),
    limit: pick(shape.limit, raw.limit, DEFAULT_SIDEBAR.limit),
    sections: pick(shape.sections, raw.sections, []),
  };
}

/** Each project on its own, so one bad entry does not lose the others; a folder listed twice keeps its first. */
function projectsFromDisk(raw: unknown): Project[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((entry) => {
    const parsed = projectSchema.safeParse(entry);
    if (!parsed.success || seen.has(parsed.data.path)) return [];
    seen.add(parsed.data.path);
    return [parsed.data];
  }).slice(-MAX_PROJECTS);
}

function pick<T>(schema: z.ZodType<T>, value: unknown, fallback: T): T {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

function parseObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
