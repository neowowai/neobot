import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const connectorSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9-]{1,64}$/),
  name: z.string().trim().min(1).max(64),
  transport: z.enum(["stdio", "http", "sse"]),
  command: z.string().min(1).nullable(),
  args: z.array(z.string()),
  url: z.string().nullable(),
  /** The values are in the secret store under `connectorSecretName(id)`. */
  envNames: z.array(z.string()),
  headerNames: z.array(z.string()),
});

const pluginSchema = z.strictObject({
  name: z.string().min(1),
  source: z.string(),
  enabled: z.boolean(),
});

const extensionsSchema = z.strictObject({
  connectors: z.array(connectorSchema),
  plugins: z.array(pluginSchema),
  disabledSkills: z.array(z.string()),
  disabledConnectors: z.array(z.string()),
});

export type SavedConnector = z.infer<typeof connectorSchema>;
export type SavedPlugin = z.infer<typeof pluginSchema>;
export type Extensions = z.infer<typeof extensionsSchema>;

const EMPTY: Extensions = { connectors: [], plugins: [], disabledSkills: [], disabledConnectors: [] };

export function skillsDir(dataDir: string): string {
  return path.join(dataDir, "skills");
}

/** Where the skills that come with NeoBot are written out, apart from the user's own. */
export function builtinSkillsDir(dataDir: string): string {
  return path.join(dataDir, "builtin-skills");
}

export function pluginsDir(dataDir: string): string {
  return path.join(dataDir, "plugins");
}

export function connectorSecretName(id: string): string {
  return `connector.${id}`;
}

export function connectorOAuthSecretName(id: string): string {
  return `connector.${id}.oauth`;
}

/**
 * `<data dir>/extensions.json`: the user's connectors, installed plugins, and which skills and
 * connectors are turned off. Read from disk every time, since sessions and the host both use it.
 */
export class ExtensionsStore {
  readonly file: string;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "extensions.json");
  }

  async get(): Promise<Extensions> {
    const text = await readFile(this.file, "utf8").catch((err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return "{}";
      throw err;
    });
    return fromDisk(text);
  }

  /** Changes are applied one at a time, each to the result of the one before. */
  update(change: (current: Extensions) => Extensions): Promise<Extensions> {
    const run = this.queue.then(async () => {
      const next = extensionsSchema.parse(change(await this.get()));
      await mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`);
      await rename(temp, this.file);
      return next;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}

/** The file may be hand-edited, so each entry is read on its own and a bad one is dropped. */
function fromDisk(text: string): Extensions {
  let raw: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(text);
    raw = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return structuredClone(EMPTY);
  }
  const each = <T>(schema: z.ZodType<T>, value: unknown): T[] =>
    Array.isArray(value) ? value.flatMap((item) => {
      const parsed = schema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }) : [];
  return {
    connectors: each(connectorSchema, raw.connectors),
    plugins: each(pluginSchema, raw.plugins),
    disabledSkills: each(z.string(), raw.disabledSkills),
    disabledConnectors: each(z.string(), raw.disabledConnectors),
  };
}
