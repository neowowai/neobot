import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

/** A set of built-in tools a session has beyond the standard ones: the browser's, or the computer's. */
export type Capability = "browser" | "computer";

const schema = z.array(z.enum(["browser", "computer"]));

/**
 * Like its connector tools, the capabilities a session starts with stay the same for its whole
 * life, across restarts and changes to Settings, because its tools are part of the cached
 * prompt prefix. They are kept beside its transcript.
 */
const FILE = "capabilities.json";

export async function saveCapabilities(sessionDir: string, capabilities: readonly Capability[]): Promise<void> {
  if (capabilities.length === 0) return;
  await writeFile(path.join(sessionDir, FILE), `${JSON.stringify(capabilities)}\n`);
}

export async function loadCapabilities(sessionDir: string): Promise<Capability[]> {
  const text = await readFile(path.join(sessionDir, FILE), "utf8").catch(() => null);
  if (text === null) return [];
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? [...new Set(parsed.data)] : [];
  } catch {
    return [];
  }
}
