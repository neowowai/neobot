import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ProjectRules } from "@neobot/protocol";

const MAX_RULE_LENGTH = 400;
const MAX_RULES_PER_PROJECT = 500;

/**
 * What the user chose to "always allow", kept per project folder in `<data dir>/permissions.json`
 * so a choice outlives the task it was made in. A rule is what a tool call's access names as
 * its `ruleKey`: a command's first words, a site, an app, a connector's tool. The file is in
 * the data folder, which no sandboxed command can write, so the agent cannot grant itself one.
 */
export class PermissionRules {
  readonly file: string;
  private current: Map<string, string[]> | null = null;
  private writing: Promise<void> = Promise.resolve();

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "permissions.json");
  }

  async of(workspace: string): Promise<string[]> {
    return [...((await this.load()).get(workspace) ?? [])];
  }

  /** Every project that has rules, by folder. */
  async list(): Promise<ProjectRules[]> {
    return [...(await this.load())]
      .filter(([, rules]) => rules.length > 0)
      .map(([workspace, rules]) => ({ workspace, rules: [...rules] }))
      .sort((a, b) => a.workspace.localeCompare(b.workspace));
  }

  async add(workspace: string, rule: string): Promise<void> {
    if (rule === "" || rule.length > MAX_RULE_LENGTH) return;
    const all = await this.load();
    const rules = all.get(workspace) ?? [];
    if (rules.includes(rule)) return;
    all.set(workspace, [...rules, rule].slice(-MAX_RULES_PER_PROJECT));
    await this.save();
  }

  async remove(workspace: string, rule: string): Promise<void> {
    const all = await this.load();
    const rules = all.get(workspace);
    if (!rules?.includes(rule)) return;
    all.set(workspace, rules.filter((r) => r !== rule));
    await this.save();
  }

  private async load(): Promise<Map<string, string[]>> {
    if (this.current) return this.current;
    const loaded = new Map<string, string[]>();
    try {
      const saved: unknown = JSON.parse(await readFile(this.file, "utf8"));
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        for (const [workspace, rules] of Object.entries(saved)) {
          if (Array.isArray(rules)) loaded.set(workspace, [...new Set(rules.filter((r): r is string => typeof r === "string" && r !== "" && r.length <= MAX_RULE_LENGTH))]);
        }
      }
    } catch {
      // No file yet, or one that cannot be read as rules: nothing is allowed that the user did not allow.
    }
    this.current ??= loaded;
    return this.current;
  }

  private save(): Promise<void> {
    const write = async () => {
      const all = Object.fromEntries([...(this.current ?? [])].filter(([, rules]) => rules.length > 0));
      await mkdir(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(all, null, 2)}\n`);
      await rename(temp, this.file);
    };
    this.writing = this.writing.then(write, write);
    return this.writing;
  }
}
