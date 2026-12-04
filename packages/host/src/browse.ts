import { execFile } from "node:child_process";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { FileChange, FileDiff, FileEntry, FilePreview } from "@neobot/protocol";
import { structuredPatch } from "diff";
import { GIT_GUARD, gitEnv, type RepoPlace } from "./repo";
import type { Workspace } from "./workspace";

const HIDDEN = new Set([".git", ".DS_Store"]);
const MAX_ENTRIES = 2000;
const MAX_TEXT_BYTES = 1_000_000;
const MAX_IMAGE_BYTES = 10_000_000;
const MAX_DIFF_BYTES = 1_000_000;
const MAX_CHANGES = 500;
const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
};

/** Before-content of a changed file; `null` means the file did not exist. */
type OriginalLoader = () => Promise<Buffer | null>;

/**
 * Read-only views of a workspace for a client's file browser and change list. Paths come
 * from the client and are checked like the agent's: symlinks resolved, nothing outside.
 */
export class WorkspaceBrowser {
  private readonly place: RepoPlace;

  constructor(
    private readonly workspace: Workspace,
    place?: RepoPlace,
  ) {
    this.place = place ?? { dir: workspace.root };
  }

  async list(rel: string): Promise<FileEntry[]> {
    const dir = await this.inside(rel);
    const dirents = await readdir(dir, { withFileTypes: true });
    const entries = await Promise.all(
      dirents
        .filter((d) => !HIDDEN.has(d.name))
        .slice(0, MAX_ENTRIES)
        .map(async (d): Promise<FileEntry | null> => {
          const abs = path.join(dir, d.name);
          const info = d.isSymbolicLink() || d.isFile() ? await stat(abs).catch(() => null) : null;
          const isDir = d.isDirectory() || Boolean(info?.isDirectory());
          if (!isDir && !info?.isFile()) return null;
          return {
            name: d.name,
            path: path.relative(this.workspace.root, abs),
            kind: isDir ? "directory" : "file",
            size: isDir ? null : (info?.size ?? null),
          };
        }),
    );
    return entries
      .filter((e): e is FileEntry => e !== null)
      .sort((a, b) =>
        a.kind !== b.kind
          ? a.kind === "directory"
            ? -1
            : 1
          : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }),
      );
  }

  async preview(rel: string): Promise<FilePreview> {
    const abs = await this.inside(rel);
    const info = await stat(abs);
    if (!info.isFile()) throw new Error("That is not a file.");
    const shown = path.relative(this.workspace.root, abs);
    const size = info.size;
    const imageType = IMAGE_TYPES[path.extname(abs).toLowerCase()];
    if (imageType) {
      if (size > MAX_IMAGE_BYTES) return { kind: "too_large", path: shown, size };
      const data = await readFile(abs);
      return { kind: "image", path: shown, size, dataUrl: `data:${imageType};base64,${data.toString("base64")}` };
    }
    if (size > MAX_TEXT_BYTES) return { kind: "too_large", path: shown, size };
    const data = await readFile(abs);
    if (isBinary(data)) return { kind: "binary", path: shown, size };
    return { kind: "text", path: shown, size, content: data.toString("utf8") };
  }

  /** `originals` are the agent's snapshots: absolute path → content before its first change. */
  async changes(originals: ReadonlyMap<string, Buffer | null>): Promise<FileChange[]> {
    const candidates = await this.candidates(originals);
    const diffs = await Promise.all([...candidates].map(([rel, load]) => this.compare(rel, load)));
    return diffs
      .filter((d): d is FileDiff => d !== null)
      .map(({ hunks: _hunks, tooLarge: _tooLarge, ...change }) => change)
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  async diff(rel: string, originals: ReadonlyMap<string, Buffer | null>): Promise<FileDiff> {
    const key = path.relative(this.workspace.root, await this.inside(rel));
    const load = (await this.candidates(originals)).get(key);
    const diff = load ? await this.compare(key, load) : null;
    return diff ?? { path: key, status: "modified", additions: 0, deletions: 0, binary: false, hunks: [], tooLarge: false };
  }

  private async inside(rel: string): Promise<string> {
    const abs = this.workspace.resolve(rel === "" ? "." : rel);
    if (!(await this.workspace.contains(abs))) throw new Error("That path is outside the project folder.");
    return abs;
  }

  /**
   * In a git repository, what differs from the last commit: the list is what a commit would
   * take, so a file the agent changed is on it only until it is committed. Git says nothing of
   * the files it ignores, and nothing at all outside a repository: there the agent's own
   * snapshots say what changed.
   */
  private async candidates(originals: ReadonlyMap<string, Buffer | null>): Promise<Map<string, OriginalLoader>> {
    const own = new Map<string, OriginalLoader>();
    for (const [abs, original] of originals) {
      const rel = path.relative(this.workspace.root, abs);
      if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
      own.set(rel, async () => original);
    }
    const result = (await this.gitCandidates()) ?? own;
    if (result !== own) {
      const unlisted = [...own.keys()].filter((rel) => !result.has(rel));
      // git 2.54: check-ignore takes -z only with --stdin.
      const ignored = unlisted.length > 0 ? await this.git(["check-ignore", "-z", "--stdin"], this.workspace.root, unlisted.join("\0")) : null;
      for (const rel of ignored?.toString("utf8").split("\0") ?? []) {
        const load = own.get(rel);
        if (load) result.set(rel, load);
      }
    }
    return new Map([...result].slice(0, MAX_CHANGES));
  }

  /** Null when the folder is not in a repository. */
  private async gitCandidates(): Promise<Map<string, OriginalLoader> | null> {
    const git = (args: string[], cwd: string) => this.git(args, cwd);
    const result = new Map<string, OriginalLoader>();
    const root = this.workspace.root;
    const top = (await git(["rev-parse", "--show-toplevel"], root))?.toString("utf8").trim();
    const status = top ? await git(["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."], root) : null;
    if (!top || !status) return null;
    const tokens = status.toString("utf8").split("\0");
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i] ?? "";
      if (token.length < 4) continue;
      const code = token.slice(0, 2);
      const repoPath = token.slice(3);
      // Renames and copies are followed by the old path, which this list does not need.
      if (code.startsWith("R") || code.startsWith("C")) i++;
      const rel = path.relative(root, path.join(top, repoPath));
      if (rel.startsWith("..")) continue;
      const isNew = code === "??" || code.startsWith("A") || code.startsWith("R") || code.startsWith("C");
      result.set(rel, isNew ? async () => null : () => git(["show", `HEAD:${repoPath}`], top));
    }
    return result;
  }

  private async compare(rel: string, loadOriginal: OriginalLoader): Promise<FileDiff | null> {
    const [original, current] = await Promise.all([
      loadOriginal(),
      readFile(this.workspace.resolve(rel)).catch(() => null),
    ]);
    if (original === null && current === null) return null;
    if (original !== null && current !== null && original.equals(current)) return null;
    const status = original === null ? "added" : current === null ? "deleted" : "modified";
    const base = { path: rel, status, additions: 0, deletions: 0, binary: false, hunks: [], tooLarge: false } as const;
    if ((original?.length ?? 0) > MAX_DIFF_BYTES || (current?.length ?? 0) > MAX_DIFF_BYTES) {
      return { ...base, hunks: [], tooLarge: true };
    }
    if ((original && isBinary(original)) || (current && isBinary(current))) return { ...base, hunks: [], binary: true };
    const patch = structuredPatch(rel, rel, original?.toString("utf8") ?? "", current?.toString("utf8") ?? "", undefined, undefined, {
      context: 3,
    });
    const hunks = patch.hunks.map((h) => ({ ...h, lines: h.lines.filter((line) => !line.startsWith("\\")) }));
    let additions = 0;
    let deletions = 0;
    for (const hunk of hunks) {
      for (const line of hunk.lines) {
        if (line.startsWith("+")) additions++;
        else if (line.startsWith("-")) deletions++;
      }
    }
    return { ...base, additions, deletions, hunks };
  }

  /** Runs git and returns its stdout, or null when git is missing or the command fails. */
  private git(args: string[], cwd: string, input?: string): Promise<Buffer | null> {
    const env = { ...gitEnv(this.place), GIT_OPTIONAL_LOCKS: "0" };
    return new Promise((resolve) => {
      const child = execFile("git", [...GIT_GUARD, ...args], { cwd, env, encoding: "buffer", maxBuffer: 32 * 1024 * 1024, timeout: 15_000 }, (err, stdout) =>
        resolve(err ? null : stdout),
      );
      child.stdin?.on("error", () => {});
      child.stdin?.end(input ?? "");
    });
  }
}

const MAX_SEARCH_RESULTS = 40;

/**
 * The files, and the folders that hold them, whose path best matches what the user typed: a
 * name that starts with it first, then one that contains it, then a path that contains it,
 * then a path with its letters in order. Without a query, the entries nearest the root.
 */
export function rankPaths(files: readonly string[], query: string, limit = MAX_SEARCH_RESULTS): FileEntry[] {
  const kinds = new Map<string, FileEntry["kind"]>();
  for (const file of files) {
    kinds.set(file, "file");
    for (let dir = path.posix.dirname(file); dir !== "." && !kinds.has(dir); dir = path.posix.dirname(dir)) kinds.set(dir, "directory");
  }
  const wanted = query.trim().toLowerCase().replace(/^\.?\//, "");
  const scored: { path: string; score: number }[] = [];
  for (const candidate of kinds.keys()) {
    const lower = candidate.toLowerCase();
    const name = path.posix.basename(lower);
    let score: number;
    if (wanted === "") score = 0;
    else if (name.startsWith(wanted)) score = 0;
    else if (name.includes(wanted)) score = 1;
    else if (lower.includes(wanted)) score = 2;
    else if (hasInOrder(lower, wanted)) score = 3;
    else continue;
    scored.push({ path: candidate, score });
  }
  const depth = (p: string) => p.split("/").length;
  return scored
    .sort((a, b) => a.score - b.score || depth(a.path) - depth(b.path) || a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit)
    .map((entry) => ({ name: path.posix.basename(entry.path), path: entry.path, kind: kinds.get(entry.path) ?? "file", size: null }));
}

function hasInOrder(text: string, letters: string): boolean {
  let at = 0;
  for (const letter of letters) {
    at = text.indexOf(letter, at);
    if (at === -1) return false;
    at++;
  }
  return true;
}

function isBinary(data: Buffer): boolean {
  return data.subarray(0, 8000).includes(0);
}
