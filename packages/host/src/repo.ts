import { mkdir, realpath, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import type { FileDiff, RepoState } from "@neobot/protocol";
import { remoteFailure } from "./git";
import { type ProcessResult, runProcess } from "./process";

/**
 * Where a task's git commands run. For a worktree, the two git directories are the ones noted
 * when it was made: git would otherwise find them through files a command of the agent's can
 * write, and so take its hooks and config from wherever those point.
 */
export interface RepoPlace {
  dir: string;
  gitDir?: string;
  commonDir?: string;
}

/** A worktree as a session keeps it. */
export interface Worktree {
  path: string;
  branch: string;
  gitDir: string;
  commonDir: string;
}

const GIT_TIMEOUT_MS = 30_000;
/** Hooks run at a commit, and a push waits for the network. */
const SLOW_GIT_TIMEOUT_MS = 5 * 60_000;

/**
 * A repository inside the workspace, such as a submodule or a folder made to look like one, has
 * a config the sandbox does not guard, and git runs the program its core.fsmonitor names
 * whenever it looks at the files there. `-c` reaches the git that git starts for a submodule too.
 */
export const GIT_GUARD = ["-c", "core.fsmonitor=false"] as const;

/** The environment for a git command the host itself runs: it never asks at a terminal, and keeps to `place`. */
export function gitEnv(place: RepoPlace): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", LANGUAGE: "en" };
  for (const name of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[name];
  if (place.gitDir && place.commonDir) Object.assign(env, { GIT_DIR: place.gitDir, GIT_COMMON_DIR: place.commonDir, GIT_WORK_TREE: place.dir });
  return env;
}

export function runGit(place: RepoPlace, args: string[], options: { timeoutMs?: number; signal?: AbortSignal; reads?: boolean } = {}): Promise<ProcessResult> {
  const env = gitEnv(place);
  // Without this a command that only looks may still rewrite the index, which runs the post-index-change hook.
  if (options.reads) env.GIT_OPTIONAL_LOCKS = "0";
  return runProcess("git", [...GIT_GUARD, ...args], { cwd: place.dir, env, timeoutMs: options.timeoutMs ?? GIT_TIMEOUT_MS, signal: options.signal }).catch(
    (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") throw new Error("Git is not installed, or NeoBot cannot find it. Install Git, then try again.");
      throw err;
    },
  );
}

/** What `git status --porcelain=v2 --branch -z` says. */
export function parseStatus(output: string): Pick<RepoState, "branch" | "head" | "upstream" | "ahead" | "behind" | "changed"> {
  const state = { branch: null as string | null, head: "", upstream: null as string | null, ahead: 0, behind: 0, changed: 0 };
  const tokens = output.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i] ?? "";
    if (token.startsWith("# branch.oid ")) {
      const oid = token.slice(13);
      state.head = oid === "(initial)" ? "" : oid.slice(0, 7);
    } else if (token.startsWith("# branch.head ")) {
      const name = token.slice(14);
      state.branch = name === "(detached)" ? null : name;
    } else if (token.startsWith("# branch.upstream ")) {
      state.upstream = token.slice(18);
    } else if (token.startsWith("# branch.ab ")) {
      const counts = /^\+(\d+) -(\d+)$/.exec(token.slice(12));
      if (counts) [state.ahead, state.behind] = [Number(counts[1]), Number(counts[2])];
    } else if (/^[1u?] /.test(token)) {
      state.changed++;
    } else if (token.startsWith("2 ")) {
      // A rename or copy is followed by the path it came from.
      state.changed++;
      i++;
    }
  }
  return state;
}

/** Where the repository of a folder stands; null when the folder is not in one, or git is missing. */
export async function repoState(place: RepoPlace): Promise<RepoState | null> {
  const status = await runGit(place, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--", "."], { reads: true }).catch(() => null);
  if (!status || status.code !== 0) return null;
  const state = parseStatus(status.stdout);
  const [heads, remotes] = await Promise.all([
    runGit(place, ["for-each-ref", "--sort=-committerdate", "--count=100", "--format=%(refname:short)", "refs/heads"], { reads: true }),
    runGit(place, ["remote"], { reads: true }),
  ]);
  const lines = (result: ProcessResult) => (result.code === 0 ? result.stdout.split("\n").filter((l) => l !== "") : []);
  const names = lines(remotes);
  const followed = state.upstream === null ? undefined : names.find((name) => state.upstream?.startsWith(`${name}/`));
  const remote = followed ?? (names.includes("origin") ? "origin" : (names[0] ?? null));
  let { ahead } = state;
  if (state.upstream === null && state.head !== "" && remote !== null) {
    // Before the first push there is nothing to be ahead of: what counts is what no remote has.
    const unpushed = await runGit(place, ["rev-list", "--count", "HEAD", "--not", "--remotes"], { reads: true });
    ahead = unpushed.code === 0 ? Number(unpushed.stdout.trim()) || 0 : 0;
  }
  return { ...state, ahead, branches: lines(heads), remote };
}

const lastLines = (output: string, count = 6) =>
  output
    .split(/[\r\n]+/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() !== "")
    .slice(-count)
    .join("\n") || "git exited without saying why.";

/** Paths from a client, each a changed file inside the folder. */
function checkedPaths(paths: readonly string[]): string[] {
  const list = paths.map(String);
  if (list.length === 0) throw new Error("Choose at least one file to commit.");
  for (const p of list) {
    if (p === "" || path.isAbsolute(p) || p.split(/[\\/]/).includes("..")) throw new Error(`${p || "An empty path"} is not a file in this folder.`);
  }
  return list;
}

/** Commits the files at `paths`, or everything changed in the folder for null. */
export async function commitChanges(place: RepoPlace, message: string, paths: readonly string[] | null): Promise<void> {
  const text = String(message).trim();
  if (text === "") throw new Error("Write a commit message first.");
  const chosen = paths === null ? null : checkedPaths(paths);
  // A file's name is taken as it is, never as a pattern or an option.
  const add = await runGit(place, ["--literal-pathspecs", "add", "-A", "--", ...(chosen ?? ["."])]);
  if (add.code !== 0) throw new Error(`The files could not be added to the commit:\n${lastLines(add.output)}`);
  const done = await runGit(place, ["--literal-pathspecs", "commit", "-m", text, ...(chosen ? ["--", ...chosen] : [])], { timeoutMs: SLOW_GIT_TIMEOUT_MS });
  if (done.timedOut) throw new Error("The commit did not finish in five minutes, most likely held up by a hook.");
  if (done.code !== 0) throw new Error(commitFailure(done.output));
}

/** Changes as text for a model to read, cut off at about `maxChars`; `total` is how many files changed in all. */
export function describeChanges(diffs: readonly FileDiff[], total: number, maxChars: number): string {
  const parts: string[] = [];
  let size = 0;
  let shown = 0;
  for (const diff of diffs) {
    const head = `--- ${diff.path} (${diff.status}, +${diff.additions} -${diff.deletions})`;
    const body = diff.binary
      ? "(binary file)"
      : diff.tooLarge
        ? "(too large to show)"
        : diff.hunks.map((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, ...h.lines].join("\n")).join("\n");
    const room = maxChars - size - head.length;
    if (room <= 0) break;
    const text = body.length > room ? `${body.slice(0, room)}\n[… the rest of this file's changes are left out]` : body;
    parts.push(`${head}\n${text}`);
    size += head.length + text.length;
    shown++;
  }
  if (shown < total) parts.push(`[… and ${total - shown} more changed file${total - shown === 1 ? "" : "s"}]`);
  return parts.join("\n\n");
}

/** A failed commit in words a person can act on. */
export function commitFailure(output: string): string {
  if (/Please tell me who you are|Author identity unknown|empty ident name/i.test(output)) {
    return 'Git does not know who is committing. Say so once in a terminal: git config --global user.name "Your Name", and the same for user.email.';
  }
  if (/nothing to commit|nothing added to commit|no changes added to commit/i.test(output)) return "There is nothing to commit.";
  return `The commit was not made:\n${lastLines(output)}`;
}

/** Checks out a local branch, or makes one from the current commit and checks it out. */
export async function switchBranch(place: RepoPlace, name: string, create: boolean): Promise<void> {
  const branch = String(name).trim();
  const valid = branch !== "" && !branch.startsWith("-") && (await runGit(place, ["check-ref-format", "--branch", branch], { reads: true })).code === 0;
  if (!valid) throw new Error(`“${branch}” cannot be a branch's name.`);
  const done = await runGit(place, create ? ["switch", "-c", branch] : ["switch", "--no-guess", branch]);
  if (done.code !== 0) throw new Error(switchFailure(branch, done.output));
}

export function switchFailure(branch: string, output: string): string {
  if (/already exists/i.test(output)) return `There is already a branch named ${branch}.`;
  if (/would be overwritten by checkout|Please commit your changes or stash them/i.test(output)) {
    return `Files changed here are different on ${branch}. Commit them first, then switch.`;
  }
  if (/already (checked out|used by worktree) at/i.test(output)) {
    return `${branch} is checked out in another folder, and a branch can be checked out in one place only.`;
  }
  if (/invalid reference|did not match any/i.test(output)) return `There is no branch named ${branch}.`;
  return `Could not switch to ${branch}:\n${lastLines(output)}`;
}

/** The host and the path of a repository on it, from a remote's address; null for a local one. */
export function remoteWeb(address: string): { host: string; path: string } | null {
  const tidy = (p: string) => p.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  const scp = /^(?:[^@/\s]+@)?([\w.-]+):(?!\/)(\S+)$/.exec(address);
  if (scp?.[1] && scp[2]) return { host: scp[1].toLowerCase(), path: tidy(scp[2]) };
  if (!/^(https?|ssh|git):\/\//i.test(address)) return null;
  try {
    const url = new URL(address);
    const where = tidy(url.pathname);
    return url.hostname && where ? { host: url.hostname.toLowerCase(), path: where } : null;
  } catch {
    return null;
  }
}

/**
 * The page that opens a pull request for a branch just pushed: the one the server named in
 * what it printed, as GitHub, GitLab, Gitea and Bitbucket do, or else the one the three public
 * hosts are known to have. Null for the default branch on a server that named none.
 */
export function pullRequestPage(remote: string, branch: string, defaultBranch: string | null, pushOutput: string): string | null {
  const named = /^remote:[ \t].*?(https?:\/\/[^\s\u001b]+)/m.exec(pushOutput)?.[1];
  if (named) {
    try {
      return new URL(named).href;
    } catch {
      // Not an address after all.
    }
  }
  const web = remoteWeb(remote);
  if (!web || branch === defaultBranch) return null;
  const inPath = branch.split("/").map(encodeURIComponent).join("/");
  if (web.host === "github.com") return `https://github.com/${web.path}/pull/new/${inPath}`;
  if (web.host === "gitlab.com") return `https://gitlab.com/${web.path}/-/merge_requests/new?merge_request%5Bsource_branch%5D=${encodeURIComponent(branch)}`;
  if (web.host === "bitbucket.org") return `https://bitbucket.org/${web.path}/pull-requests/new?source=${encodeURIComponent(branch)}`;
  return null;
}

/** A failed push in words a person can act on. */
export function pushFailure(output: string): string {
  const known = remoteFailure(output);
  if (known) return known;
  if (/\[rejected\]|non-fast-forward|fetch first|Updates were rejected/i.test(output)) {
    return "The remote has commits this branch does not have. Bring them in first, for instance by asking for a pull or a rebase, then push again.";
  }
  if (/protected branch|pre-receive hook declined|remote rejected/i.test(output)) {
    return `The server refused the push:\n${lastLines(output.replace(/^remote:\s*/gm, ""))}`;
  }
  return `The push failed:\n${lastLines(output)}`;
}

/** Pushes the branch checked out, to the branch it follows or else to one of its own name. Returns where a pull request for it is opened, if known. */
export async function pushBranch(place: RepoPlace, signal?: AbortSignal): Promise<string | null> {
  const state = await repoState(place);
  if (!state) throw new Error("This folder is not in a git repository.");
  if (state.branch === null) throw new Error("No branch is checked out here. Make a branch first, then push it.");
  if (state.head === "") throw new Error("There is no commit to push yet.");
  const { remote, branch, upstream } = state;
  if (remote === null) throw new Error("This repository has no remote to push to. Add one in a terminal with git remote add.");
  const args = upstream?.startsWith(`${remote}/`) ? ["push", remote, `${branch}:${upstream.slice(remote.length + 1)}`] : ["push", "--set-upstream", remote, branch];
  const pushed = await runGit(place, args, { timeoutMs: SLOW_GIT_TIMEOUT_MS, signal });
  if (pushed.aborted) throw new Error("The push was stopped.");
  if (pushed.timedOut) throw new Error("The push did not finish in five minutes.");
  if (pushed.code !== 0) throw new Error(pushFailure(pushed.output));
  const [address, main] = await Promise.all([
    runGit(place, ["remote", "get-url", remote], { reads: true }),
    runGit(place, ["symbolic-ref", "--short", `refs/remotes/${remote}/HEAD`], { reads: true }),
  ]);
  const defaultBranch = main.code === 0 ? main.stdout.trim().slice(remote.length + 1) : null;
  return pullRequestPage(address.stdout.trim(), upstream ? upstream.slice(remote.length + 1) : branch, defaultBranch, pushed.output);
}

/** A branch for a task's worktree, named after what the task is about when that can be written in a branch name. */
export function worktreeBranch(hint: string, id: string): string {
  const words = String(hint)
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return `neobot/${words === "" ? id.slice(0, 8) : `${words}-${id.slice(0, 4)}`}`;
}

/** Makes a worktree of the project's repository at `dir`, on a new branch from the commit checked out there. */
export async function addWorktree(project: string, dir: string, branch: string): Promise<Worktree> {
  const repo = { dir: project };
  const top = await runGit(repo, ["rev-parse", "--show-toplevel"], { reads: true });
  if (top.code !== 0) throw new Error("A worktree needs a git repository, and this folder is not in one.");
  if ((await realpath(top.stdout.trim())) !== (await realpath(project))) {
    throw new Error("A worktree is made of a whole repository, and this project is a folder inside one. Add the repository's top folder as a project to work in a worktree.");
  }
  if ((await runGit(repo, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { reads: true })).code !== 0) {
    throw new Error("The repository has no commit yet, so there is nothing for a worktree to start from.");
  }
  await mkdir(path.dirname(dir), { recursive: true });
  const made = await runGit(repo, ["worktree", "add", "-b", branch, "--", dir, "HEAD"], { timeoutMs: SLOW_GIT_TIMEOUT_MS });
  if (made.code !== 0) throw new Error(`The worktree could not be made:\n${lastLines(made.output)}`);
  const dirs = await runGit({ dir }, ["rev-parse", "--absolute-git-dir", "--git-common-dir"], { reads: true });
  const [gitDir, commonDir] = dirs.stdout.split("\n");
  if (dirs.code !== 0 || !gitDir || !commonDir) throw new Error("The worktree was made, but git could not say where it keeps it.");
  return { path: dir, branch, gitDir, commonDir: path.resolve(dir, commonDir) };
}

/**
 * Takes a worktree away, with whatever was not committed in it. Its branch goes too when
 * everything on it is in the project's own branch, and stays otherwise, so no commit is lost.
 */
export async function removeWorktree(project: string, worktree: Worktree): Promise<void> {
  const repo = { dir: project };
  const removed = await runGit(repo, ["worktree", "remove", "--force", worktree.path]).catch(() => null);
  await rm(worktree.path, { recursive: true, force: true });
  await rmdir(path.dirname(worktree.path)).catch(() => {});
  if (!removed) return;
  await runGit(repo, ["worktree", "prune"]).catch(() => {});
  await runGit(repo, ["branch", "-d", "--", worktree.branch]).catch(() => {});
}
