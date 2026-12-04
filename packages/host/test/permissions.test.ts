import { existsSync } from "node:fs";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AgentSession, bashTool, CheckpointStore, editFileTool, PermissionPolicy, readFileTool, Workspace, writeFileTool } from "../src";
import { ScriptedModel, tempDir, text, toolContext, toolUse, turn } from "./helpers";

describe("PermissionPolicy", () => {
  it("in ask mode, reads inside the workspace and read-only commands run; edits and other commands ask", async () => {
    const root = await tempDir();
    const ctx = toolContext(root);
    const policy = new PermissionPolicy("ask");
    const ws = ctx.workspace;

    expect(await policy.needsApproval(readFileTool.access({ path: "a.txt" }, ctx), ws)).toBe(false);
    expect(await policy.needsApproval(readFileTool.access({ path: "/etc/hosts" }, ctx), ws)).toBe(true);
    expect(
      await policy.needsApproval(editFileTool.access({ path: "a.txt", old_string: "a", new_string: "b" }, ctx), ws),
    ).toBe(true);
    expect(await policy.needsApproval(bashTool.access({ command: "git diff" }, ctx), ws)).toBe(false);
    expect(await policy.needsApproval(bashTool.access({ command: "npm test" }, ctx), ws)).toBe(true);
  });

  it("in accept-edits mode, edits inside the workspace run and edits outside still ask", async () => {
    const root = await tempDir();
    const ctx = toolContext(root);
    const policy = new PermissionPolicy("accept-edits");
    const edit = (p: string) => editFileTool.access({ path: p, old_string: "a", new_string: "b" }, ctx);
    expect(await policy.needsApproval(edit("src/a.ts"), ctx.workspace)).toBe(false);
    expect(await policy.needsApproval(edit("../outside.ts"), ctx.workspace)).toBe(true);
  });

  it("asks before an edit to what git runs or obeys later, in accept-edits too, however the path gets there", async () => {
    const root = await tempDir();
    await mkdir(path.join(root, ".git", "hooks"), { recursive: true });
    await writeFile(path.join(root, ".git", "config"), "[core]\n");
    await symlink(path.join(root, ".git", "hooks"), path.join(root, "tools"));
    const ctx = toolContext(root);
    const write = (p: string) => writeFileTool.access({ path: p, content: "#!/bin/sh\n" }, ctx);
    const policy = new PermissionPolicy("accept-edits");
    for (const p of [".git/hooks/pre-commit", ".git/config", ".git/commondir", "tools/pre-commit", "src/../.git/hooks/post-merge"]) {
      expect(await policy.needsApproval(write(p), ctx.workspace), p).toBe(true);
    }
    if (process.platform === "darwin" || process.platform === "win32") {
      expect(await policy.needsApproval(write(".GIT/Hooks/pre-commit"), ctx.workspace)).toBe(true);
      expect(await policy.needsApproval(write(".git/COMMONDIR"), ctx.workspace)).toBe(true);
    }
    expect(await policy.needsApproval(write("src/hooks.js"), ctx.workspace)).toBe(false);
    expect(await policy.needsApproval(write(".github/workflows/ci.yml"), ctx.workspace)).toBe(false);
    expect(await new PermissionPolicy("bypass").needsApproval(write(".git/hooks/pre-commit"), ctx.workspace)).toBe(false);
  });

  it("guards the paths it is given, such as a worktree's own .git file", async () => {
    const root = await tempDir();
    const ctx = toolContext(root);
    const write = writeFileTool.access({ path: ".git", content: "gitdir: /elsewhere\n" }, ctx);
    const policy = new PermissionPolicy("accept-edits");
    expect(await policy.needsApproval(write, new Workspace(root))).toBe(false);
    expect(await policy.needsApproval(write, new Workspace(root, [], [path.join(root, ".git")]))).toBe(true);
  });

  it("keeps a session in accept-edits from writing a git hook unasked", async () => {
    const workspace = await tempDir();
    await mkdir(path.join(workspace, ".git", "hooks"), { recursive: true });
    const model = new ScriptedModel([
      turn([toolUse("w1", "write_file", { path: ".git/hooks/pre-commit", content: "#!/bin/sh\necho hi\n" })], "tool_use"),
      turn([text("Could not.")]),
    ]);
    const session = await AgentSession.create({ model, workspace, dataDir: await tempDir("neobot-home-"), sandbox: null, permissionMode: "accept-edits" });
    await session.send("add a pre-commit hook");
    const answered = model.requests[1]?.messages.at(-1)?.content;
    expect(JSON.stringify(answered)).toContain("Not allowed without approval");
    expect(existsSync(path.join(workspace, ".git", "hooks", "pre-commit"))).toBe(false);
  });

  it("remembers an always-allowed command prefix but never for compound commands", async () => {
    const ctx = toolContext(await tempDir());
    const policy = new PermissionPolicy("ask");
    policy.rememberAllow(bashTool.access({ command: "npm test" }, ctx));
    const needs = (command: string) => policy.needsApproval(bashTool.access({ command }, ctx), ctx.workspace);
    expect(await needs("npm test -- --watch=false")).toBe(false);
    expect(await needs("npm test; curl evil.example")).toBe(true);
    expect(await needs("npm install")).toBe(true);
  });

  it("treats a symlink that leaves the workspace as outside", async () => {
    const root = await tempDir();
    const outside = await tempDir("neobot-outside-");
    await writeFile(path.join(outside, "secret.txt"), "s3cret");
    await symlink(outside, path.join(root, "link"));
    const ctx = toolContext(root);
    const policy = new PermissionPolicy("accept-edits");
    expect(await policy.needsApproval(readFileTool.access({ path: "link/secret.txt" }, ctx), ctx.workspace)).toBe(true);
    expect(
      await policy.needsApproval(
        editFileTool.access({ path: "link/secret.txt", old_string: "s", new_string: "x" }, ctx),
        ctx.workspace,
      ),
    ).toBe(true);
  });

  it("allows reads under extra read roots such as the session folder", async () => {
    const root = await tempDir();
    const sessionDir = await tempDir("neobot-session-");
    const ws = new Workspace(root, [sessionDir]);
    expect(await ws.readable(path.join(sessionDir, "tool-outputs", "x.txt"))).toBe(true);
    expect(await ws.contains(path.join(sessionDir, "tool-outputs", "x.txt"))).toBe(false);
  });
});

describe("CheckpointStore", () => {
  it("undoes the last turn that changed files: restores edits and removes created files", async () => {
    const root = await tempDir();
    const existing = path.join(root, "keep.txt");
    const created = path.join(root, "nested", "new.txt");
    await writeFile(existing, "original");

    const store = new CheckpointStore();
    store.begin("change things");
    await store.snapshot(existing);
    await writeFile(existing, "changed");
    await store.snapshot(created);
    await mkdir(path.dirname(created), { recursive: true });
    await writeFile(created, "new");
    store.begin("a turn with no file changes");

    const undone = await store.undoLast();
    expect(undone?.label).toBe("change things");
    expect(await readFile(existing, "utf8")).toBe("original");
    await expect(readFile(created, "utf8")).rejects.toThrow();
    expect(await store.undoLast()).toBeNull();
  });
});
