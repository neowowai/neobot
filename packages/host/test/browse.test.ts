import { execFileSync } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HostService, MemorySecretStore } from "../src";
import { WorkspaceBrowser } from "../src/browse";
import { Workspace } from "../src/workspace";
import { ScriptedModel, tempDir, text, toolUse, turn } from "./helpers";

async function project() {
  const root = await tempDir();
  await mkdir(path.join(root, "src"));
  await mkdir(path.join(root, ".git"));
  await writeFile(path.join(root, "src", "app.ts"), "export const a = 1;\n");
  await writeFile(path.join(root, "README.md"), "# Demo\n");
  await writeFile(path.join(root, "logo.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]));
  await writeFile(path.join(root, "data.bin"), Buffer.from([1, 0, 2, 0, 3]));
  return { root, browser: new WorkspaceBrowser(new Workspace(root)) };
}

describe("WorkspaceBrowser", () => {
  it("lists folders first, hides .git, and previews text, images and binaries", async () => {
    const { browser } = await project();
    const entries = await browser.list("");
    expect(entries.map((e) => [e.name, e.kind])).toEqual([
      ["src", "directory"],
      ["data.bin", "file"],
      ["logo.png", "file"],
      ["README.md", "file"],
    ]);
    expect(await browser.list("src")).toEqual([{ name: "app.ts", path: "src/app.ts", kind: "file", size: 20 }]);

    expect(await browser.preview("README.md")).toEqual({ kind: "text", path: "README.md", size: 7, content: "# Demo\n" });
    expect(await browser.preview("logo.png")).toMatchObject({ kind: "image", dataUrl: expect.stringMatching(/^data:image\/png;base64,/) });
    expect(await browser.preview("data.bin")).toMatchObject({ kind: "binary", size: 5 });
  });

  it("refuses paths that leave the workspace, including through symlinks", async () => {
    const { root, browser } = await project();
    const outside = await tempDir("neobot-outside-");
    await writeFile(path.join(outside, "secret.txt"), "no");
    await symlink(outside, path.join(root, "escape"));

    await expect(browser.preview("../secret.txt")).rejects.toThrow(/outside the project/);
    await expect(browser.list("escape")).rejects.toThrow(/outside the project/);
    await expect(browser.preview("escape/secret.txt")).rejects.toThrow(/outside the project/);
  });

  it("diffs files against the agent's snapshots", async () => {
    const { root, browser } = await project();
    await writeFile(path.join(root, "src", "app.ts"), "export const a = 2;\nexport const b = 3;\n");
    await writeFile(path.join(root, "NEW.md"), "fresh\n");
    const originals = new Map<string, Buffer | null>([
      [path.join(root, "src", "app.ts"), Buffer.from("export const a = 1;\n")],
      [path.join(root, "NEW.md"), null],
      [path.join(root, "README.md"), Buffer.from("# Demo\n")],
    ]);

    expect(await browser.changes(originals)).toEqual([
      { path: "NEW.md", status: "added", additions: 1, deletions: 0, binary: false },
      { path: "src/app.ts", status: "modified", additions: 2, deletions: 1, binary: false },
    ]);
    const diff = await browser.diff("src/app.ts", originals);
    expect(diff.hunks).toEqual([
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 2,
        lines: ["-export const a = 1;", "+export const a = 2;", "+export const b = 3;"],
      },
    ]);
  });

  it("includes uncommitted git changes, made by anyone", async () => {
    const root = await tempDir();
    const run = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
    run("init", "-q");
    run("config", "user.email", "test@example.invalid");
    run("config", "user.name", "test");
    await writeFile(path.join(root, "kept.txt"), "one\n");
    await writeFile(path.join(root, "gone.txt"), "bye\n");
    run("add", ".");
    run("commit", "-qm", "init");
    await writeFile(path.join(root, "kept.txt"), "one\ntwo\n");
    await writeFile(path.join(root, "untracked.txt"), "new\n");
    execFileSync("rm", [path.join(root, "gone.txt")]);

    const browser = new WorkspaceBrowser(new Workspace(root));
    expect(await browser.changes(new Map())).toEqual([
      { path: "gone.txt", status: "deleted", additions: 0, deletions: 1, binary: false },
      { path: "kept.txt", status: "modified", additions: 1, deletions: 0, binary: false },
      { path: "untracked.txt", status: "added", additions: 1, deletions: 0, binary: false },
    ]);
  });
});

describe("HostService file access", () => {
  it("browses only folders chosen for tasks and reports what a session changed", async () => {
    const dataDir = await tempDir("neobot-home-");
    const { root } = await project();
    const other = await tempDir();
    const model = new ScriptedModel([
      turn([toolUse("t1", "write_file", { path: "NOTES.md", content: "notes\n" })], "tool_use"),
      turn([text("done")]),
    ]);
    const events: string[] = [];
    let ended!: () => void;
    const done = new Promise<void>((resolve) => (ended = resolve));
    const host = new HostService({
      dataDir,
      secrets: new MemorySecretStore(),
      createModel: () => model,
      emit: (e) => {
        events.push(e.type);
        if (e.type === "run_end") ended();
      },
    });

    await expect(host.listDirectory(other, "")).rejects.toThrow(/not one of your project folders/);
    await host.updateSettings({ permissionMode: "accept-edits" });
    const { id } = await host.createSession(root);
    expect((await host.listDirectory(root, "")).map((e) => e.name)).toContain("README.md");

    await host.send(id, "write notes");
    await done;
    expect(await host.listChanges(id)).toEqual([
      { path: "NOTES.md", status: "added", additions: 1, deletions: 0, binary: false },
    ]);
    expect((await host.getFileDiff(id, "NOTES.md")).hunks[0]?.lines).toEqual(["+notes"]);
    expect(await host.readWorkspaceFile(root, "NOTES.md")).toMatchObject({ kind: "text", content: "notes\n" });
  });
});
