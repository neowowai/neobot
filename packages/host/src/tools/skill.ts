import { readFile } from "node:fs/promises";
import { z } from "zod";
import { parseSkillFile } from "../extensions/skills";
import { defineTool, ToolError } from "./types";

export const skillTool = defineTool({
  name: "skill",
  description:
    "Load a skill: instructions, often with scripts and reference files, for a particular kind of task. The first " +
    "message lists the skills available and what each is for. When the task matches one, load it before you start " +
    "and follow it. Load a skill once; its text stays in the conversation. Paths in a skill are relative to the " +
    "folder the result names: read its files with read_file and run its scripts with bash.",
  schema: z.object({
    name: z.string().min(1).describe("The skill's name as listed, e.g. `pdf` or `some-plugin:review`"),
  }),
  access: (input, ctx) => {
    const skill = ctx.skills?.find((s) => s.name === input.name);
    return { kind: "read", paths: skill ? [skill.file] : [], summary: `load skill ${input.name}`, target: input.name };
  },
  run: async (input, ctx) => {
    const skills = ctx.skills ?? [];
    const skill = skills.find((s) => s.name === input.name);
    if (!skill) {
      const names = skills.map((s) => s.name).join(", ");
      throw new ToolError(
        names ? `There is no skill named ${input.name}. Available: ${names}.` : `There is no skill named ${input.name}; this session has none.`,
      );
    }
    const text = await readFile(skill.file, "utf8").catch(() => null);
    if (text === null) throw new ToolError(`The ${skill.name} skill can no longer be read from ${skill.file}.`);
    return `<skill name="${skill.name}" folder="${skill.path}">\n${parseSkillFile(text).body}\n</skill>`;
  },
});
