import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ProviderId } from "@neobot/protocol";
import { beforeAll, describe, expect, it } from "vitest";
import { HostService, MemorySecretStore, type ModelClient, type ModelTurnRequest } from "../src";
import {
  addWorktree,
  commitFailure,
  describeChanges,
  parseStatus,
  pullRequestPage,
  pushFailure,
  remoteWeb,
  repoState,
  switchFailure,
  worktreeBranch,
} from "../src/repo";
import { type CommandSandbox, protectedPaths, systemSandbox, worktreeLimits } from "../src/sandbox";
import { bashTool } from "../src/tools/bash";
import type { ToolContext } from "../src/tools/types";
import { EventLog, tempDir, text, toolContext, toolUse, turn } from "./helpers";

// The git of these tests has no user settings: nobody's hooks, signing or default branch name.
beforeAll(async () => {
  const config = path.join(await tempDir("neobot-gitconfig-"), "config");
  await writeFile(config, "[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n");
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
});

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** A repository with one commit, and a remote beside it that has that commit. */
async function repository() {
  const root = await tempDir("neobot-repo-");
  const remote = path.join(await tempDir("neobot-remote-"), "origin.git");
  git(root, "init", "-q");
  await writeFile(path.join(root, "README.md"), "# Project\n");
  await writeFile(path.join(root, ".gitignore"), "ignored/\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "Start the project");
  execFileSync("git", ["init", "-q", "--bare", remote]);
  git(root, "remote", "add", "origin", remote);
  git(root, "push", "-q", "-u", "origin", "main");
  return { root, remote };
}

function hostWith(model: ModelClient, dataDir: string, log = new EventLog()) {
  const host = new HostService({ dataDir, secrets: new MemorySecretStore(), emit: log.emit, createModel: () => model, sandbox: null });
  const say = async (id: string, prompt: string) => {
    const ended = log.next("run_end");
    await host.send(id, prompt);
    await ended;
  };
  return { host, say };
}

function scripted(replies: ModelClient["turn"] extends (r: ModelTurnRequest) => Promise<infer T> ? T[] : never) {
  const requests: ModelTurnRequest[] = [];
  const model: ModelClient = {
    provider: "anthropic" as ProviderId,
    name: "scripted",
    turn: async (request) => {
      requests.push({ ...request, messages: structuredClone(request.messages) });
      const next = replies.shift();
      if (!next) throw new Error("the scripted model ran out of replies");
      return next;
    },
  };
  return { model, requests };
}

describe("reading git", () => {
  it("reads the branch, what it follows and how many files changed from git status", () => {
    const status = [
      "# branch.oid 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b",
      "# branch.head feature/login",
      "# branch.upstream origin/feature/login",
      "# branch.ab +2 -1",
      "1 .M N... 100644 100644 100644 aaaa bbbb src/app.ts",
      "2 R. N... 100644 100644 100644 aaaa bbbb R100 new name.ts",
      "1 old name.ts",
      "? notes.md",
      "u UU N... 100644 100644 100644 100644 aaaa bbbb cccc both.ts",
      "",
    ].join("\0");
    expect(parseStatus(status)).toEqual({ branch: "feature/login", head: "1a2b3c4", upstream: "origin/feature/login", ahead: 2, behind: 1, changed: 4 });
    expect(parseStatus("# branch.oid (initial)\0# branch.head main\0")).toEqual({ branch: "main", head: "", upstream: null, ahead: 0, behind: 0, changed: 0 });
    expect(parseStatus("# branch.oid 1a2b3c4d5e\0# branch.head (detached)\0").branch).toBeNull();
  });

  it("finds a remote's host and path however its address is written", () => {
    expect(remoteWeb("https://github.com/acme/app.git")).toEqual({ host: "github.com", path: "acme/app" });
    expect(remoteWeb("git@github.com:acme/app.git")).toEqual({ host: "github.com", path: "acme/app" });
    expect(remoteWeb("ssh://git@gitlab.example.com:2222/group/sub/app.git")).toEqual({ host: "gitlab.example.com", path: "group/sub/app" });
    expect(remoteWeb("http://user:secret@10.0.0.5/team/app")).toEqual({ host: "10.0.0.5", path: "team/app" });
    expect(remoteWeb("/srv/git/app.git")).toBeNull();
    expect(remoteWeb("../app")).toBeNull();
  });

  it("opens a pull request where the server said, or where the public hosts are known to", () => {
    const gitlab = "remote: \nremote: To create a merge request for fix, visit:        \nremote:   http://git.example.com/team/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=fix        \nremote: \nTo http://10.0.0.5/team/app.git\n";
    expect(pullRequestPage("http://10.0.0.5/team/app.git", "fix", "main", gitlab)).toBe(
      "http://git.example.com/team/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=fix",
    );
    expect(pullRequestPage("git@github.com:acme/app.git", "feature/a b", "main", "To github.com:acme/app.git\n")).toBe("https://github.com/acme/app/pull/new/feature/a%20b");
    expect(pullRequestPage("https://gitlab.com/acme/app.git", "fix", "main", "")).toBe(
      "https://gitlab.com/acme/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=fix",
    );
    expect(pullRequestPage("https://bitbucket.org/acme/app.git", "fix", "main", "")).toBe("https://bitbucket.org/acme/app/pull-requests/new?source=fix");
    expect(pullRequestPage("git@github.com:acme/app.git", "main", "main", "")).toBeNull();
    expect(pullRequestPage("https://git.example.com/acme/app.git", "fix", "main", "")).toBeNull();
    expect(pullRequestPage("/srv/git/app.git", "fix", "main", "")).toBeNull();
    // Only what the server printed counts, not an address that happens to be in the output.
    expect(pullRequestPage("/srv/git/app.git", "fix", "main", "To https://elsewhere.example/x.git\n")).toBeNull();
  });

  it("names a worktree's branch after the task when the words can be a branch name", () => {
    expect(worktreeBranch("Fix the login page!", "0a1b2c3d-0000")).toBe("neobot/fix-the-login-page-0a1b");
    expect(worktreeBranch("修复登录页面", "0a1b2c3d-0000")).toBe("neobot/0a1b2c3d");
    expect(worktreeBranch("", "0a1b2c3d-0000")).toBe("neobot/0a1b2c3d");
    expect(worktreeBranch(`Make ${"very ".repeat(30)}long`, "0a1b2c3d-0000")).toMatch(/^neobot\/make-very(-very)+-0a1b$/);
    expect(worktreeBranch(`Make ${"very ".repeat(30)}long`, "0a1b2c3d-0000").length).toBeLessThanOrEqual(52);
  });

  it("says what went wrong in words that can be acted on", () => {
    expect(commitFailure("Author identity unknown\n\n*** Please tell me who you are.\n")).toMatch(/git config --global user\.name/);
    expect(commitFailure("On branch main\nnothing to commit, working tree clean\n")).toBe("There is nothing to commit.");
    expect(commitFailure("eslint found 2 errors\nhusky - pre-commit script failed (code 1)\n")).toBe(
      "The commit was not made:\neslint found 2 errors\nhusky - pre-commit script failed (code 1)",
    );
    expect(pushFailure(" ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs\n")).toMatch(/has commits this branch does not have/);
    expect(pushFailure("fatal: could not read Username for 'https://example.com': terminal prompts disabled\n")).toMatch(/needs a sign-in/);
    expect(pushFailure("remote: GitLab: You are not allowed to push code to protected branches on this project.\n ! [remote rejected] main -> main (pre-receive hook declined)\n")).toMatch(
      /^The server refused the push:\nGitLab: You are not allowed/,
    );
    expect(switchFailure("dev", "error: Your local changes to the following files would be overwritten by checkout:\n\ta.txt\n")).toMatch(/Commit them first/);
    expect(switchFailure("dev", "fatal: a branch named 'dev' already exists\n")).toBe("There is already a branch named dev.");
    expect(switchFailure("dev", "fatal: 'dev' is already used by worktree at '/tmp/x'\n")).toMatch(/checked out in another folder/);
  });

  it("writes changes out for a model, and stops when there is too much", () => {
    const diff = (name: string, lines: string[]) => ({
      path: name,
      status: "modified" as const,
      additions: lines.length,
      deletions: 0,
      binary: false,
      tooLarge: false,
      hunks: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: lines.length, lines }],
    });
    expect(describeChanges([diff("a.ts", ["+one"])], 1, 1000)).toBe("--- a.ts (modified, +1 -0)\n@@ -1,0 +1,1 @@\n+one");
    const long = describeChanges([diff("a.ts", ["+".padEnd(500, "x")]), diff("b.ts", ["+two"]), diff("c.ts", ["+three"])], 5, 300);
    expect(long).toContain("[… the rest of this file's changes are left out]");
    expect(long).not.toContain("b.ts");
    expect(long.endsWith("[… and 4 more changed files]")).toBe(true);
  });
});

describe("committing, branching and pushing a task's work", () => {
  it("commits the chosen files, makes a branch, pushes it, and lists only what is not committed yet", async () => {
    const { root, remote } = await repository();
    const { model, requests } = scripted([
      turn([toolUse("w1", "write_file", { path: "notes.md", content: "notes\n" }), toolUse("w2", "write_file", { path: "ignored/cache.txt", content: "cached\n" })], "tool_use"),
      turn([text("Written.")]),
      turn([text("```\nAdd notes\n\nThey say what the project is for.\n```")]),
    ]);
    const { host, say } = hostWith(model, await tempDir("neobot-home-"));
    await host.updateSettings({ permissionMode: "accept-edits" });
    const { id } = await host.createSession(root);
    await say(id, "write notes");
    await writeFile(path.join(root, "other.md"), "other\n");

    expect(await host.getRepo(id)).toEqual({ branch: "main", head: git(root, "rev-parse", "--short=7", "HEAD"), branches: ["main"], remote: "origin", upstream: "origin/main", ahead: 0, behind: 0, changed: 2 });
    // A file git ignores is still shown as changed: the agent's own snapshot says so.
    expect((await host.listChanges(id)).map((c) => c.path)).toEqual(["ignored/cache.txt", "notes.md", "other.md"]);

    expect(await host.suggestCommitMessage(id, ["notes.md"])).toBe("Add notes\n\nThey say what the project is for.");
    const asked = requests.at(-1);
    expect(asked?.system).toMatch(/^You write git commit messages/);
    expect(asked?.tools).toEqual([]);
    expect(asked?.messages).toEqual([
      { role: "user", content: "<recent-commits>\nStart the project\n</recent-commits>\n\n<changes>\n--- notes.md (added, +1 -0)\n@@ -1,0 +1,1 @@\n+notes\n</changes>" },
    ]);
    // What it cost is the task's, though nothing of it is in the conversation.
    expect((await host.openSession(id)).spending.usage.inputTokens).toBe(3);
    expect((await host.openSession(id)).items).toHaveLength(4);

    await expect(host.commitChanges(id, "  ", null)).rejects.toThrow(/Write a commit message/);
    await expect(host.commitChanges(id, "Escape", ["../elsewhere.txt"])).rejects.toThrow(/not a file in this folder/);
    await expect(host.commitChanges(id, "Nothing", [])).rejects.toThrow(/at least one file/);
    expect(await host.commitChanges(id, "Add notes", ["notes.md"])).toMatchObject({ branch: "main", ahead: 1, changed: 1 });
    expect(git(root, "show", "--stat", "--format=%s", "HEAD")).toMatch(/^Add notes\n\n notes\.md \| 1 \+\n/);
    expect((await host.listChanges(id)).map((c) => c.path)).toEqual(["ignored/cache.txt", "other.md"]);

    await expect(host.switchBranch(id, "-b", true)).rejects.toThrow(/cannot be a branch's name/);
    await expect(host.switchBranch(id, "main", true)).rejects.toThrow("There is already a branch named main.");
    await expect(host.switchBranch(id, "nowhere", false)).rejects.toThrow("There is no branch named nowhere.");
    expect(await host.switchBranch(id, "feature/notes", true)).toMatchObject({ branch: "feature/notes", upstream: null, ahead: 1, branches: ["feature/notes", "main"] });
    expect(await host.commitChanges(id, "Add the other file", null)).toMatchObject({ ahead: 2, changed: 0 });

    const pushed = await host.pushBranch(id);
    expect(pushed).toEqual({ repo: expect.objectContaining({ branch: "feature/notes", upstream: "origin/feature/notes", ahead: 0 }), page: null });
    expect(execFileSync("git", ["log", "--format=%s", "feature/notes"], { cwd: remote, encoding: "utf8" })).toBe("Add the other file\nAdd notes\nStart the project\n");
    // The second push goes to the branch it follows.
    await writeFile(path.join(root, "third.md"), "third\n");
    await host.commitChanges(id, "Add a third", null);
    expect((await host.pushBranch(id)).repo).toMatchObject({ ahead: 0 });
    expect(await host.switchBranch(id, "main", false)).toMatchObject({ branch: "main", ahead: 1 });
  });

  it("says a folder is not a repository, and refuses to commit while the task is working", async () => {
    const plain = await tempDir();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const model: ModelClient = {
      provider: "anthropic",
      name: "slow",
      turn: async () => {
        await held;
        return turn([text("Done.")]);
      },
    };
    const log = new EventLog();
    const { host } = hostWith(model, await tempDir("neobot-home-"), log);
    const { id } = await host.createSession(plain);
    expect(await host.getRepo(id)).toBeNull();
    expect(await host.getProjectRepo(plain)).toBeNull();
    await expect(host.getProjectRepo(await tempDir())).rejects.toThrow(/not one of your project folders/);
    await expect(host.pushBranch(id)).rejects.toThrow(/not in a git repository/);

    const ended = log.next("run_end");
    await host.send(id, "work");
    await expect(host.commitChanges(id, "Too early", null)).rejects.toThrow(/still working/);
    await expect(host.switchBranch(id, "x", true)).rejects.toThrow(/still working/);
    release();
    await ended;
  });

  it("does not run the program a repository inside the workspace names as its file monitor", async () => {
    const { root } = await repository();
    const marker = path.join(await tempDir(), "ran");
    await writeFile(path.join(root, "monitor.sh"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\n`, { mode: 0o755 });
    git(root, "config", "core.fsmonitor", path.join(root, "monitor.sh"));
    git(root, "status");
    expect(existsSync(marker)).toBe(true);
    execFileSync("rm", [marker]);

    expect(await repoState({ dir: root })).toMatchObject({ branch: "main", changed: 1 });
    expect(existsSync(marker)).toBe(false);
  });
});

describe("a task in a worktree of its own", () => {
  it("works on a new branch in a folder of its own, and leaves the project's folder as it was", async () => {
    const { root } = await repository();
    const dataDir = await tempDir("neobot-home-");
    const { model } = scripted([turn([toolUse("w1", "write_file", { path: "fix.md", content: "fixed\n" })], "tool_use"), turn([text("Fixed.")])]);
    const { host, say } = hostWith(model, dataDir);
    await host.updateSettings({ permissionMode: "accept-edits" });

    const view = await host.createSession(root, { worktree: true, hint: "Fix the login page" });
    const { worktree } = view;
    expect(view.workspace).toBe(root);
    expect(worktree?.branch).toMatch(/^neobot\/fix-the-login-page-[0-9a-f]{4}$/);
    expect(worktree?.path.startsWith(`${dataDir}-worktrees${path.sep}`)).toBe(true);
    expect(path.basename(worktree?.path ?? "")).toBe(path.basename(root));
    if (!worktree) throw new Error("no worktree");

    await say(view.id, "fix it");
    expect(await readFile(path.join(worktree.path, "fix.md"), "utf8")).toBe("fixed\n");
    expect(existsSync(path.join(root, "fix.md"))).toBe(false);
    expect((await host.listChanges(view.id)).map((c) => c.path)).toEqual(["fix.md"]);
    expect((await host.listDirectory(worktree.path, "")).map((e) => e.name)).toContain("fix.md");
    expect(await host.getProjectRepo(root)).toMatchObject({ branch: "main", changed: 0 });

    expect(await host.commitChanges(view.id, "Fix the login page", null)).toMatchObject({ branch: worktree.branch, changed: 0, ahead: 1 });
    expect(git(root, "log", "--format=%s", "-1", worktree.branch)).toBe("Fix the login page");
    expect(git(root, "rev-parse", "--abbrev-ref", "HEAD")).toBe("main");

    // Git is told where the worktree's directories are: the files that say so are the agent's to write.
    await writeFile(path.join(worktree.path, ".git"), "gitdir: /nowhere\n");
    expect(await host.getRepo(view.id)).toMatchObject({ branch: worktree.branch });

    // The task is the project's in every list, and is found again after a restart.
    expect((await host.listSessions())[0]).toMatchObject({ workspace: root, worktree });
    const { host: reopened } = hostWith(model, dataDir);
    expect(await reopened.openSession(view.id)).toMatchObject({ workspace: root, worktree });
    expect(await reopened.getRepo(view.id)).toMatchObject({ branch: worktree.branch, changed: 0 });
  });

  it("goes with its task, unless another task works there; a branch with commits stays", async () => {
    const { root } = await repository();
    const { model } = scripted([turn([text("One.")]), turn([text("Two.")])]);
    const { host, say } = hostWith(model, await tempDir("neobot-home-"));
    const first = await host.createSession(root, { worktree: true });
    const dir = first.worktree?.path ?? "";
    const branch = first.worktree?.branch ?? "";
    expect(branch).toMatch(/^neobot\/[0-9a-f]{8}$/);
    await say(first.id, "one");
    await say(first.id, "two");
    const second = await host.forkSession(first.id, 2);
    expect(second.worktree).toEqual(first.worktree);

    await writeFile(path.join(dir, "work.md"), "work\n");
    await host.commitChanges(first.id, "Do the work", null);
    await host.deleteSession(first.id);
    expect(existsSync(dir)).toBe(true);
    await host.deleteSession(second.id);
    expect(existsSync(dir)).toBe(false);
    expect(git(root, "worktree", "list", "--porcelain")).not.toContain(dir);
    expect(git(root, "log", "--format=%s", "-1", branch)).toBe("Do the work");

    // A worktree nothing was committed in leaves no branch behind.
    const idle = await host.createSession(root, { worktree: true });
    await writeFile(path.join(idle.worktree?.path ?? "", "scratch.md"), "scratch\n");
    await host.deleteSession(idle.id);
    expect(existsSync(idle.worktree?.path ?? "")).toBe(false);
    expect(git(root, "branch", "--list", idle.worktree?.branch ?? "")).toBe("");
  });

  it("is refused where there is no repository to make it from, and leaves nothing behind", async () => {
    const dataDir = await tempDir("neobot-home-");
    const { host } = hostWith(scripted([]).model, dataDir);
    await expect(host.createSession(await tempDir(), { worktree: true })).rejects.toThrow(/needs a git repository/);

    const empty = await tempDir();
    git(empty, "init", "-q");
    await expect(host.createSession(empty, { worktree: true })).rejects.toThrow(/no commit yet/);

    const { root } = await repository();
    await mkdir(path.join(root, "packages", "app"), { recursive: true });
    await expect(host.createSession(path.join(root, "packages", "app"), { worktree: true })).rejects.toThrow(/a folder inside one/);
    expect(existsSync(`${dataDir}-worktrees`)).toBe(false);
    expect(await host.listSessions()).toEqual([]);
  });
});

const sandbox = await systemSandbox();

describe.skipIf(sandbox === null)("a worktree in the system's sandbox", () => {
  it("lets a command commit there, and keeps the repository's hooks and config and the worktree's own pointers as they are", async () => {
    const { root } = await repository();
    const worktree = await addWorktree(root, path.join(await tempDir("neobot-worktrees-"), "w", "project"), "neobot/sandboxed");
    const own = worktreeLimits(worktree);
    const ctx: ToolContext = {
      ...toolContext(worktree.path),
      sandbox: {
        runner: sandbox as CommandSandbox,
        limits: { writable: [worktree.path, ...own.writable], protected: [...protectedPaths(worktree.path), ...own.protected], unreadable: [] },
      },
    };
    const run = (command: string) => bashTool.run({ command }, ctx) as Promise<string>;

    expect(await run("echo work > work.md && git add -A && git commit -qm 'Work in the sandbox' && git log --format=%s -1")).toBe("Work in the sandbox");
    expect(git(root, "log", "--format=%s", "-1", "neobot/sandboxed")).toBe("Work in the sandbox");

    expect(await run(`echo '#!/bin/sh' > ${JSON.stringify(path.join(worktree.commonDir, "hooks", "pre-commit"))}`)).toMatch(/Operation not permitted/);
    expect(await run(`echo '[core]' >> ${JSON.stringify(path.join(worktree.commonDir, "config"))}`)).toMatch(/Operation not permitted/);
    expect(await run("echo 'gitdir: /tmp/elsewhere' > .git")).toMatch(/Operation not permitted/);
    expect(await run(`echo /tmp/elsewhere > ${JSON.stringify(path.join(worktree.gitDir, "commondir"))}`)).toMatch(/Operation not permitted/);
  });
});
