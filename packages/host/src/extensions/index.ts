import os from "node:os";
import path from "node:path";
import type { SecretStore } from "../secrets";
import { type ConnectorDefinition, expandPlaceholders, type ServerConfig } from "./connectors";
import type { OAuthState, OAuthStore } from "./oauth";
import { placeBuiltinSkills } from "./builtin";
import { type PluginContents, readPlugin } from "./plugins";
import { findSkills, type Skill, type SkillRoot } from "./skills";
import {
  connectorOAuthSecretName,
  connectorSecretName,
  builtinSkillsDir,
  type Extensions,
  ExtensionsStore,
  pluginsDir,
  type SavedPlugin,
  skillsDir,
} from "./store";

export interface LoadedPlugin {
  saved: SavedPlugin;
  dir: string;
  /** Null when the folder cannot be read as a plugin; `problem` says why. */
  contents: PluginContents | null;
  problem: string | null;
}

export interface ConnectorSecrets {
  env: Record<string, string>;
  headers: Record<string, string>;
}

/** What is installed and turned on, read fresh from the data folder on every call. */
export class ExtensionCatalog {
  readonly store: ExtensionsStore;

  constructor(
    readonly dataDir: string,
    private readonly secrets: SecretStore | null = null,
  ) {
    this.store = new ExtensionsStore(dataDir);
  }

  async plugins(ext?: Extensions): Promise<LoadedPlugin[]> {
    const saved = (ext ?? (await this.store.get())).plugins;
    return Promise.all(
      saved.map(async (plugin) => {
        const dir = path.join(pluginsDir(this.dataDir), plugin.name);
        try {
          return { saved: plugin, dir, contents: await readPlugin(dir), problem: null };
        } catch (err) {
          return { saved: plugin, dir, contents: null, problem: (err as Error).message };
        }
      }),
    );
  }

  /**
   * The workspace's own skills first, then the user's, then those of enabled plugins, then
   * those that come with NeoBot; a skill shadows a later one of the same name.
   */
  async skills(workspace: string | null): Promise<Skill[]> {
    const ext = await this.store.get();
    const roots: SkillRoot[] = [];
    if (workspace) {
      for (const dir of [".neobot", ".claude"]) roots.push({ dir: path.join(workspace, dir, "skills"), source: "project", plugin: null });
    }
    roots.push({ dir: skillsDir(this.dataDir), source: "user", plugin: null });
    for (const plugin of await this.plugins(ext)) {
      if (!plugin.saved.enabled || !plugin.contents) continue;
      for (const dir of plugin.contents.skillRoots) roots.push({ dir, source: "plugin", plugin: plugin.saved.name });
    }
    await placeBuiltinSkills(this.dataDir);
    roots.push({ dir: builtinSkillsDir(this.dataDir), source: "builtin", plugin: null });
    return findSkills(roots, new Set(ext.disabledSkills));
  }

  /** The user's connectors, then those of enabled plugins, each with its secrets filled in. */
  async connectors(): Promise<ConnectorDefinition[]> {
    const ext = await this.store.get();
    const disabled = new Set(ext.disabledConnectors);
    const env = process.env;
    const definitions: ConnectorDefinition[] = [];
    for (const saved of ext.connectors) {
      const secrets = await this.connectorSecrets(saved.id);
      const config: ServerConfig = { ...saved, env: secrets.env, headers: secrets.headers };
      definitions.push({ ...expandAll(config, env), id: saved.id, name: saved.name, cwd: null, plugin: null, enabled: !disabled.has(saved.id) });
    }
    for (const plugin of await this.plugins(ext)) {
      if (!plugin.saved.enabled || !plugin.contents) continue;
      const vars = { ...env, CLAUDE_PLUGIN_ROOT: plugin.dir, NEOBOT_PLUGIN_ROOT: plugin.dir };
      for (const [name, config] of Object.entries(plugin.contents.servers)) {
        const id = `plugin/${plugin.saved.name}/${name}`;
        definitions.push({ ...expandAll(config, vars), id, name, cwd: plugin.dir, plugin: plugin.saved.name, enabled: !disabled.has(id) });
      }
    }
    return definitions;
  }

  /** A connector's OAuth sign-in, encrypted in the secret store; saving an empty state forgets it. */
  oauthStore(id: string): OAuthStore {
    const name = connectorOAuthSecretName(id);
    return {
      load: async () => {
        const text = (await this.secrets?.get(name)) ?? null;
        try {
          return text === null ? {} : (JSON.parse(text) as OAuthState);
        } catch {
          return {};
        }
      },
      save: async (state) => {
        if (!this.secrets) throw new Error("There is nowhere to keep a sign-in.");
        if (Object.keys(state).length === 0) await this.secrets.delete(name);
        else await this.secrets.set(name, JSON.stringify(state));
      },
    };
  }

  async connectorSecrets(id: string): Promise<ConnectorSecrets> {
    const text = (await this.secrets?.get(connectorSecretName(id))) ?? null;
    if (text === null) return { env: {}, headers: {} };
    try {
      const parsed = JSON.parse(text) as Partial<ConnectorSecrets>;
      return { env: { ...parsed.env }, headers: { ...parsed.headers } };
    } catch {
      return { env: {}, headers: {} };
    }
  }
}

/** The skills a new session in `workspace` offers: found, turned on, and usable. */
export async function sessionSkills(dataDir: string, workspace: string): Promise<Skill[]> {
  return (await new ExtensionCatalog(dataDir).skills(workspace)).filter((s) => s.enabled && s.problem === null);
}

function expandAll(config: ServerConfig, vars: Readonly<Record<string, string | undefined>>): ServerConfig {
  const one = (text: string) => expandPlaceholders(text, vars);
  // Commands are written as for a shell, which expands a leading ~; spawn passes it through as is.
  const word = (text: string) => {
    const expanded = one(text);
    return expanded === "~" ? os.homedir() : expanded.startsWith("~/") ? path.join(os.homedir(), expanded.slice(2)) : expanded;
  };
  const map = (record: Record<string, string>) => Object.fromEntries(Object.entries(record).map(([k, v]) => [k, one(v)]));
  return {
    transport: config.transport,
    command: config.command === null ? null : word(config.command),
    args: config.args.map(word),
    url: config.url === null ? null : one(config.url),
    env: map(config.env),
    headers: map(config.headers),
  };
}
