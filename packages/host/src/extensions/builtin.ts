import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { webDesign } from "./builtin/web-design";
import { builtinSkillsDir } from "./store";

/** A skill that comes with NeoBot: its folder's name and its files, which sit directly in that folder. */
export interface BuiltinSkill {
  folder: string;
  files: Readonly<Record<string, string>>;
}

export const BUILTIN_SKILLS: readonly BuiltinSkill[] = [webDesign];

const placed = new Map<string, Promise<void>>();

/**
 * Writes the skills that come with NeoBot into the data folder, once a run. The agent then reads
 * their files like any other skill's, and its file tools, which may not change the data folder,
 * leave them as shipped. What differs from this version's skills is put back, and what this
 * version does not ship is removed.
 */
export function placeBuiltinSkills(dataDir: string): Promise<void> {
  const root = builtinSkillsDir(dataDir);
  let done = placed.get(root);
  if (!done) {
    // A data folder that cannot be written only leaves this run without them.
    done = writeSkills(root, BUILTIN_SKILLS).catch(() => {});
    placed.set(root, done);
  }
  return done;
}

export async function writeSkills(root: string, skills: readonly BuiltinSkill[]): Promise<void> {
  const shipped = new Set(skills.map((s) => s.folder));
  for (const entry of await readdir(root).catch(() => [])) {
    if (!shipped.has(entry)) await rm(path.join(root, entry), { recursive: true, force: true });
  }
  for (const skill of skills) {
    const dir = path.join(root, skill.folder);
    await mkdir(dir, { recursive: true });
    for (const entry of await readdir(dir)) {
      if (!Object.hasOwn(skill.files, entry)) await rm(path.join(dir, entry), { recursive: true, force: true });
    }
    for (const [name, text] of Object.entries(skill.files)) {
      const file = path.join(dir, name);
      if ((await readFile(file, "utf8").catch(() => null)) !== text) await writeFile(file, text);
    }
  }
}
