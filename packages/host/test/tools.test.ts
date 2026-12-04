import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bashTool, editFileTool, globTool, grepTool, readFileTool, todoWriteTool, writeFileTool } from "../src";
import { tempDir, toolContext } from "./helpers";

describe("read_file", () => {
  it("numbers lines and pages with offset and limit", async () => {
    const root = await tempDir();
    await writeFile(path.join(root, "a.txt"), "one\ntwo\nthree\nfour\n");
    const ctx = toolContext(root);

    const all = await readFileTool.run({ path: "a.txt" }, ctx);
    expect(all).toBe("     1\tone\n     2\ttwo\n     3\tthree\n     4\tfour");

    const page = await readFileTool.run({ path: "a.txt", offset: 2, limit: 2 }, ctx);
    expect(page).toBe("     2\ttwo\n     3\tthree\n[1 more lines; read again with offset=4]");
  });

  it("refuses directories and binary files", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "dir"));
    await writeFile(path.join(root, "bin"), Buffer.from([1, 0, 2]));
    const ctx = toolContext(root);
    await expect(readFileTool.run({ path: "dir" }, ctx)).rejects.toThrow("is a directory");
    await expect(readFileTool.run({ path: "bin" }, ctx)).rejects.toThrow("binary");
  });
});

describe("edit_file", () => {
  it("requires a read first, then replaces a unique string and shows the result", async () => {
    const root = await tempDir();
    const file = path.join(root, "app.ts");
    await writeFile(file, "const a = 1;\nconst b = 2;\n");
    const ctx = toolContext(root);

    await expect(
      editFileTool.run({ path: "app.ts", old_string: "a = 1", new_string: "a = 10" }, ctx),
    ).rejects.toThrow("Read app.ts with read_file before changing it");

    await readFileTool.run({ path: "app.ts" }, ctx);
    const result = await editFileTool.run({ path: "app.ts", old_string: "a = 1", new_string: "a = 10" }, ctx);
    expect(result).toContain("Edited app.ts (1 replacement)");
    expect(result).toContain("const a = 10;");
    expect(await readFile(file, "utf8")).toBe("const a = 10;\nconst b = 2;\n");

    await editFileTool.run({ path: "app.ts", old_string: "b = 2", new_string: "b = 20" }, ctx);
    expect(await readFile(file, "utf8")).toBe("const a = 10;\nconst b = 20;\n");
  });

  it("refuses an ambiguous match unless replace_all is set", async () => {
    const root = await tempDir();
    const file = path.join(root, "x.txt");
    await writeFile(file, "foo foo foo");
    const ctx = toolContext(root);
    await readFileTool.run({ path: "x.txt" }, ctx);

    await expect(editFileTool.run({ path: "x.txt", old_string: "foo", new_string: "bar" }, ctx)).rejects.toThrow(
      "appears 3 times",
    );
    const result = await editFileTool.run(
      { path: "x.txt", old_string: "foo", new_string: "$&bar", replace_all: true },
      ctx,
    );
    expect(result).toContain("3 replacements");
    expect(await readFile(file, "utf8")).toBe("$&bar $&bar $&bar");
  });

  it("refuses when the file changed after it was read", async () => {
    const root = await tempDir();
    const file = path.join(root, "x.txt");
    await writeFile(file, "hello");
    const ctx = toolContext(root);
    await readFileTool.run({ path: "x.txt" }, ctx);
    await writeFile(file, "hello world");
    const later = new Date(Date.now() + 5_000);
    await utimes(file, later, later);
    await expect(editFileTool.run({ path: "x.txt", old_string: "hello", new_string: "bye" }, ctx)).rejects.toThrow(
      "changed since you last read it",
    );
  });
});

describe("write_file", () => {
  it("creates new files with their directories but will not overwrite an unread file", async () => {
    const root = await tempDir();
    const ctx = toolContext(root);
    expect(await writeFileTool.run({ path: "src/new.ts", content: "a\nb\n" }, ctx)).toBe(
      "Created src/new.ts (2 lines).",
    );
    await writeFile(path.join(root, "existing.txt"), "keep me");
    await expect(writeFileTool.run({ path: "existing.txt", content: "x" }, ctx)).rejects.toThrow(
      "Read existing.txt with read_file",
    );
  });
});

describe("glob and grep", () => {
  it("search the workspace and respect .gitignore", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, ".gitignore"), "ignored.ts\n");
    await writeFile(path.join(root, "src/a.ts"), "export const answer = 42;\n");
    await writeFile(path.join(root, "src/b.ts"), "export const other = 1;\n");
    await writeFile(path.join(root, "ignored.ts"), "answer\n");
    const ctx = toolContext(root);

    expect(await globTool.run({ pattern: "**/*.ts" }, ctx)).toBe("src/a.ts\nsrc/b.ts");
    expect(await globTool.run({ pattern: "a.ts" }, ctx)).toBe("src/a.ts");
    expect(await globTool.run({ pattern: "*.ts", path: "src" }, ctx)).toBe("src/a.ts\nsrc/b.ts");
    expect(await globTool.run({ pattern: "src/*.ts" }, ctx)).toBe("src/a.ts\nsrc/b.ts");
    expect(await grepTool.run({ pattern: "answer" }, ctx)).toBe("src/a.ts");
    expect(await grepTool.run({ pattern: "answer", mode: "content" }, ctx)).toBe(
      "src/a.ts:1:export const answer = 42;",
    );
    expect(await grepTool.run({ pattern: "nothing-here" }, ctx)).toBe("No matches.");
  });
});

describe("bash", () => {
  it("returns combined output and reports a failing exit code", async () => {
    const root = await tempDir();
    const ctx = toolContext(root);
    expect(await bashTool.run({ command: "echo out; echo err >&2" }, ctx)).toBe("out\nerr");
    expect(await bashTool.run({ command: "exit 3" }, ctx)).toBe("(no output)\n[exit code 3]");
    expect(await bashTool.run({ command: "pwd" }, ctx)).toBe(root);
  });

  it("kills a command that runs past its timeout", async () => {
    const ctx = toolContext(await tempDir());
    const started = Date.now();
    const result = await bashTool.run({ command: "sleep 30", timeout_ms: 1000 }, ctx);
    expect(result).toContain("timed out after 1s");
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("classifies commands for the permission policy", () => {
    const ctx = toolContext("/tmp");
    const access = (command: string) => bashTool.access({ command }, ctx);
    expect(access("ls src").readOnly).toBe(true);
    expect(access("git status").readOnly).toBe(true);
    expect(access("git push").readOnly).toBe(false);
    expect(access("cat /etc/passwd").readOnly).toBe(false);
    expect(access("cat ../secret").readOnly).toBe(false);
    expect(access("npm test").ruleKey).toBe("bash:npm test");
    expect(access("npm test && rm -rf x").ruleKey).toBeUndefined();
    expect(access("ls; rm -rf x").readOnly).toBe(false);
  });
});

describe("todo_write", () => {
  it("replaces the checklist and renders it", async () => {
    const ctx = toolContext(await tempDir());
    const result = await todoWriteTool.run(
      {
        todos: [
          { content: "read code", status: "completed" },
          { content: "fix bug", status: "in_progress" },
          { content: "run tests", status: "pending" },
        ],
      },
      ctx,
    );
    expect(result).toBe("[x] read code\n[>] fix bug\n[ ] run tests");
    expect(ctx.todos).toHaveLength(3);
  });
});
