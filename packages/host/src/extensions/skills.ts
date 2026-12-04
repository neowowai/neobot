import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { SkillInfo, SkillSource } from "@neobot/protocol";
import { parse as parseYaml } from "yaml";

export const SKILL_FILE = "SKILL.md";

/** The Agent Skills format caps descriptions at this length. */
const MAX_DESCRIPTION = 1024;

export interface Skill extends SkillInfo {
  /** The SKILL.md file. */
  file: string;
}

/**
 * A folder of skill folders. A plugin's may also be a single skill folder, since its manifest
 * can point at one. A plugin's name prefixes its skills' names.
 */
export interface SkillRoot {
  dir: string;
  source: SkillSource;
  plugin: string | null;
}

/** Splits SKILL.md into its YAML front matter and the instructions after it. */
export function parseSkillFile(text: string): { meta: Record<string, unknown>; body: string } {
  const match = /^﻿?---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { meta: {}, body: text.trim() };
  let meta: unknown = null;
  try {
    meta = parseYaml(match[1] ?? "");
  } catch {
    // Treated as no front matter: the skill then reports a missing description.
  }
  const isRecord = meta !== null && typeof meta === "object" && !Array.isArray(meta);
  return { meta: isRecord ? (meta as Record<string, unknown>) : {}, body: text.slice(match[0].length).trim() };
}

/**
 * Skills in `roots`, in order. When two have the same name the first is kept, so earlier
 * roots take precedence. Skills whose id is in `disabled` are returned with `enabled: false`.
 */
export async function findSkills(roots: readonly SkillRoot[], disabled: ReadonlySet<string>): Promise<Skill[]> {
  const found: Skill[] = [];
  const names = new Set<string>();
  for (const root of roots) {
    for (const dir of await skillFolders(root)) {
      const text = await readFile(path.join(dir, SKILL_FILE), "utf8").catch(() => null);
      if (text === null) continue;
      const skill = toSkill(root, dir, text, disabled);
      if (names.has(skill.name)) continue;
      names.add(skill.name);
      found.push(skill);
    }
  }
  return found;
}

async function skillFolders({ dir, source }: SkillRoot): Promise<string[]> {
  if (source === "plugin" && (await readFile(path.join(dir, SKILL_FILE)).catch(() => null)) !== null) return [dir];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith("."))
    .map((e) => path.join(dir, e.name))
    .sort();
}

function toSkill(root: SkillRoot, dir: string, text: string, disabled: ReadonlySet<string>): Skill {
  const { meta } = parseSkillFile(text);
  const folder = path.basename(dir);
  const ownName = oneLine(typeof meta.name === "string" ? meta.name : "") || folder;
  const description = oneLine(typeof meta.description === "string" ? meta.description : "");
  const id = root.plugin ? `${root.source}/${root.plugin}/${folder}` : `${root.source}/${folder}`;
  return {
    id,
    name: root.plugin ? `${root.plugin}:${ownName}` : ownName,
    description: description.length > MAX_DESCRIPTION ? `${description.slice(0, MAX_DESCRIPTION - 1)}…` : description,
    source: root.source,
    plugin: root.plugin,
    path: dir,
    file: path.join(dir, SKILL_FILE),
    enabled: !disabled.has(id),
    problem: description === "" ? "SKILL.md has no description in its front matter, so the agent would not know when to use it." : null,
  };
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function skillInfo({ file: _file, ...info }: Skill): SkillInfo {
  return info;
}
