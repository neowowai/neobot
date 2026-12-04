import { randomUUID } from "node:crypto";
import { access, cp, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { gitAddress } from "../git";
import { runProcess } from "../process";
import { parseServers, type ServerConfig } from "./connectors";
import { pluginsDir } from "./store";

/** The folder and manifest of the Claude Code plugin layout, which NeoBot reads as is. */
const MANIFEST = path.join(".claude-plugin", "plugin.json");
const MARKETPLACE = path.join(".claude-plugin", "marketplace.json");
const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const CLONE_TIMEOUT_MS = 120_000;

const paths = z.union([z.string(), z.array(z.string())]);
const manifestSchema = z.looseObject({
  name: z.string(),
  version: z.string().optional(),
  description: z.string().optional(),
  author: z.union([z.string(), z.looseObject({ name: z.string().optional() })]).optional(),
  skills: paths.optional(),
  mcpServers: z.union([paths, z.record(z.string(), z.unknown())]).optional(),
});

export interface PluginContents {
  name: string;
  version: string | null;
  description: string;
  author: string | null;
  /** Folders that hold its skills. */
  skillRoots: string[];
  /** Its MCP servers, with `${CLAUDE_PLUGIN_ROOT}` and other placeholders not yet filled in. */
  servers: Record<string, ServerConfig>;
  unsupported: string[];
}

/** Reads a plugin folder; throws with the reason when it is not one. */
export async function readPlugin(dir: string): Promise<PluginContents> {
  const text = await readFile(path.join(dir, MANIFEST), "utf8").catch(() => null);
  if (text === null) {
    if (await exists(path.join(dir, MARKETPLACE))) {
      throw new Error("This is a plugin marketplace, a list of plugins, not a plugin. Install one of its plugins from that plugin's own folder.");
    }
    throw new Error(`There is no ${MANIFEST} here, so this is not a plugin.`);
  }
  let manifest: z.infer<typeof manifestSchema>;
  try {
    manifest = manifestSchema.parse(JSON.parse(text));
  } catch {
    throw new Error(`${MANIFEST} is not valid: it needs at least a "name".`);
  }
  if (!PLUGIN_NAME.test(manifest.name)) {
    throw new Error(`"${manifest.name}" cannot be a plugin name: use letters, digits, dots, dashes and underscores.`);
  }

  const inside = (rel: string) => {
    const abs = path.resolve(dir, rel);
    const relative = path.relative(dir, abs);
    return relative.startsWith("..") || path.isAbsolute(relative) ? null : abs;
  };
  const list = (value: string | string[] | undefined) => (value === undefined ? [] : typeof value === "string" ? [value] : value);

  const skillRoots = [path.join(dir, "skills"), ...list(manifest.skills).flatMap((p) => inside(p) ?? [])];

  const serverSources: unknown[] = [];
  const readJson = async (file: string) => {
    const raw = await readFile(file, "utf8").catch(() => null);
    if (raw === null) return;
    try {
      serverSources.push(JSON.parse(raw));
    } catch {
      throw new Error(`${path.relative(dir, file)} is not valid JSON.`);
    }
  };
  await readJson(path.join(dir, ".mcp.json"));
  const declared = manifest.mcpServers;
  if (typeof declared === "string" || Array.isArray(declared)) {
    for (const file of list(declared)) {
      const abs = inside(file);
      if (abs) await readJson(abs);
    }
  } else if (declared) {
    serverSources.push(declared);
  }
  const servers: Record<string, ServerConfig> = {};
  for (const source of serverSources) Object.assign(servers, parseServers(source).servers);

  const unsupported: string[] = [];
  for (const [part, marker] of [
    ["commands", "commands"],
    ["agents", "agents"],
    ["hooks", path.join("hooks", "hooks.json")],
  ] as const) {
    if (manifest[part] !== undefined || (await exists(path.join(dir, marker)))) unsupported.push(part);
  }

  const author = typeof manifest.author === "string" ? manifest.author : (manifest.author?.name ?? null);
  return {
    name: manifest.name,
    version: manifest.version ?? null,
    description: manifest.description ?? "",
    author,
    skillRoots,
    servers,
    unsupported,
  };
}

/**
 * Installs a plugin from a git address (`owner/repo` meaning GitHub) or an absolute folder
 * path into `<data dir>/plugins/<name>`. Returns its name and where it came from.
 */
export async function installPlugin(dataDir: string, source: string): Promise<{ name: string; source: string }> {
  const trimmed = source.trim();
  if (trimmed === "" || trimmed.startsWith("-")) throw new Error("Give a git address or a folder.");
  const root = pluginsDir(dataDir);
  await mkdir(root, { recursive: true });
  const staging = path.join(root, `.install-${randomUUID()}`);
  try {
    const remote = gitAddress(trimmed);
    if (remote) {
      const result = await runProcess("git", ["clone", "--depth", "1", "--", remote, staging], {
        cwd: root,
        timeoutMs: CLONE_TIMEOUT_MS,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      });
      if (result.code !== 0) {
        const output = result.output.trim().split("\n").slice(-4).join("\n");
        throw new Error(result.timedOut ? `git clone took longer than ${CLONE_TIMEOUT_MS / 1000} seconds.` : `git clone failed: ${output}`);
      }
    } else {
      if (!path.isAbsolute(trimmed) || !(await stat(trimmed).catch(() => null))?.isDirectory()) {
        throw new Error(`${trimmed} is neither a git address nor a folder.`);
      }
      await cp(trimmed, staging, { recursive: true, filter: (src) => path.basename(src) !== ".git" });
    }
    const plugin = await readPlugin(staging);
    const target = path.join(root, plugin.name);
    if (await exists(target)) throw new Error(`A plugin named ${plugin.name} is already installed. Uninstall it first.`);
    await rename(staging, target);
    return { name: plugin.name, source: remote ?? trimmed };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export async function deletePlugin(dataDir: string, name: string): Promise<void> {
  if (!PLUGIN_NAME.test(name)) throw new Error(`Unknown plugin ${name}.`);
  await rm(path.join(pluginsDir(dataDir), name), { recursive: true, force: true });
}

function exists(file: string): Promise<boolean> {
  return access(file).then(
    () => true,
    () => false,
  );
}
