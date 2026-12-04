import { realpath } from "node:fs/promises";
import path from "node:path";
import { protectedPaths } from "./sandbox";

/**
 * The directory the agent works in. Paths from the model are untrusted: every
 * check resolves symlinks of the longest existing prefix, so a link inside the
 * workspace that points outside it does not count as inside.
 */
export class Workspace {
  private realRoot: string | undefined;

  private readonly extraReadRoots: string[];

  /**
   * `guarded` are paths whose contents run or are obeyed later, as the user and outside any
   * sandbox: git's hooks and config, the repository's own unless a worktree's are given. An edit
   * there is the user's to approve in every mode but bypass.
   */
  constructor(
    readonly root: string,
    extraReadRoots: readonly string[] = [],
    private readonly guarded: readonly string[] = protectedPaths(root),
  ) {
    this.extraReadRoots = [...extraReadRoots];
  }

  /** Lets the agent read a file or folder outside the workspace, such as one the user attached. */
  allowRead(abs: string): void {
    if (!this.extraReadRoots.includes(abs)) this.extraReadRoots.push(abs);
  }

  resolve(p: string): string {
    return path.resolve(this.root, p);
  }

  display(abs: string): string {
    const rel = path.relative(this.root, abs);
    return rel === "" ? "." : isOutside(rel) ? abs : rel;
  }

  async contains(abs: string): Promise<boolean> {
    this.realRoot ??= await realpath(this.root);
    return within(this.realRoot, await realpathOfExistingPrefix(abs));
  }

  /** Whether `abs`, its links followed, is one of the guarded paths or inside one. */
  async guards(abs: string): Promise<boolean> {
    const target = comparable(await realpathOfExistingPrefix(abs));
    for (const guarded of this.guarded) {
      if (within(comparable(await realpathOfExistingPrefix(guarded)), target)) return true;
    }
    return false;
  }

  async readable(abs: string): Promise<boolean> {
    if (await this.contains(abs)) return true;
    const real = await realpathOfExistingPrefix(abs);
    for (const extra of this.extraReadRoots) {
      if (within(await realpathOfExistingPrefix(extra), real)) return true;
    }
    return false;
  }
}

/**
 * The file systems macOS and Windows make by default ignore case, so `.GIT/HOOKS` is `.git/hooks`
 * there; realpath gives an existing path its stored case, but a path not made yet keeps the case
 * it was given.
 */
function comparable(p: string): string {
  return process.platform === "darwin" || process.platform === "win32" ? p.toLowerCase() : p;
}

function isOutside(rel: string): boolean {
  return rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}

function within(root: string, target: string): boolean {
  return !isOutside(path.relative(root, target));
}

async function realpathOfExistingPrefix(abs: string): Promise<string> {
  let current = abs;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(await realpath(current), ...rest.reverse());
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return abs;
      rest.push(path.basename(current));
      current = parent;
    }
  }
}
