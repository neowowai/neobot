import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, rmdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { runProcess } from "./process";

/** Where a sandboxed command may write, and what it may not read. */
export interface SandboxLimits {
  /** Folders the command may change: the workspace and the session's own folder. */
  writable: string[];
  /** Folders inside `writable` it may still not change, because what is there runs or is obeyed later. */
  protected: string[];
  /** Folders and files it may not read: credentials. */
  unreadable: string[];
}

/** Runs a command so that the operating system holds it to `limits`, whatever the command tries. */
export interface CommandSandbox {
  /** Shown to the model and the user, e.g. "macOS Seatbelt". */
  readonly name: string;
  /** What a command it stopped is told it could not do, when that is not what Seatbelt holds a command to. */
  readonly holds?: string;
  /**
   * True for a sandbox not yet proven on enough systems for a command to run unasked because
   * of it: its commands are held all the same, and asked about as if they were not.
   */
  readonly experimental?: boolean;
  /**
   * The program and arguments that run `command` with bash inside the sandbox. `done` is to be
   * called once the command has ended, to take away what holding it left behind.
   */
  wrap(command: string, limits: SandboxLimits): Promise<{ file: string; args: string[]; done?: () => Promise<void> }>;
}

const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/**
 * The sandbox this system offers, or null. macOS has Seatbelt, unless this process is already
 * inside a sandbox, where macOS lets none be started. Linux has bubblewrap, which is used only
 * when NEOBOT_LINUX_SANDBOX=1 asks for it and it then passes a test of what it has to hold: it
 * has not been proven here on enough systems yet. Windows has none.
 */
export async function systemSandbox(): Promise<CommandSandbox | null> {
  if (process.platform === "linux") return process.env.NEOBOT_LINUX_SANDBOX === "1" ? bubblewrap() : null;
  if (process.platform !== "darwin" || !existsSync(SANDBOX_EXEC)) return null;
  const works = await new Promise<boolean>((resolve) =>
    execFile(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"], { timeout: 10_000 }, (err) => resolve(err === null)),
  );
  if (!works) return null;
  return {
    name: "macOS Seatbelt",
    wrap: async (command, limits) => {
      const { profile, params } = seatbeltProfile(await resolved(limits));
      return { file: SANDBOX_EXEC, args: ["-p", profile, ...params.flatMap(([key, value]) => ["-D", `${key}=${value}`]), "/bin/bash", "-c", command] };
    },
  };
}

/** What a command may not read whatever task it is part of: keys and tokens other programs keep in the home folder. */
export function credentialPaths(home = os.homedir()): string[] {
  return [
    ".ssh",
    ".gnupg",
    ".aws",
    ".azure",
    ".kube",
    ".config/gcloud",
    ".config/gh",
    ".docker/config.json",
    ".netrc",
    ".git-credentials",
    ".local/share/keyrings",
    ".password-store",
  ].map((p) => path.join(home, p));
}

const BWRAP = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap"];
const BUBBLEWRAP_HOLDS =
  "no network at all, not even to other programs on this computer; no changes outside the workspace and its own temporary folder; and no changes to .git, so nothing is committed from inside it";

type PathKind = "dir" | "file" | null;

/**
 * The arguments that have bubblewrap (0.4 or later) hold a command to `limits`, up to the `--`
 * the command follows. The whole file system is there to read and nothing to write, except:
 *
 * - the writable folders, and `tmp` in place of /tmp and /var/tmp. The real ones hold other
 *   programs' sockets (X11's, ssh-agent's), which a read-only mount does not keep a command
 *   from connecting to; so does /run/user (the session's D-Bus, through which systemd would
 *   start anything outside), which is hidden.
 * - a `.git` any protected path lies in stays read-only as a whole. bubblewrap cannot refuse a
 *   file that does not exist yet (`.git/commondir`), only mount over what does. Where there is
 *   no `.git` at all an empty read-only one is put there, so none can be made with hooks of its
 *   own; its mount point is a real, empty folder while the command runs, listed in `made`.
 * - what may not be read is covered: a folder by an empty one, a file by /dev/null.
 *
 * A net namespace of its own leaves the command no network and no abstract sockets; a pid
 * namespace, no other process to signal. Throws for a protected path that is missing and not
 * in a `.git`: there is no way to hold a command to it.
 */
export function bubblewrapArgs(limits: SandboxLimits, tmp: string, kind: (target: string) => PathKind): { args: string[]; made: string[] } {
  const args = ["--die-with-parent", "--unshare-net", "--unshare-pid", "--unshare-ipc", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--bind", tmp, "/tmp"];
  if (kind("/var/tmp") === "dir") args.push("--bind", tmp, "/var/tmp");
  if (kind("/run/user") === "dir") args.push("--tmpfs", "/run/user");
  const writable = limits.writable.filter((dir) => kind(dir) === "dir");
  for (const dir of writable) args.push("--bind", dir, dir);

  const within = (root: string, target: string) => target === root || target.startsWith(`${root}${path.sep}`);
  const made: string[] = [];
  const closed = new Set<string>();
  for (const target of limits.protected) {
    if (!writable.some((dir) => within(dir, target) || within(target, dir))) continue;
    const parts = target.split(path.sep);
    const at = parts.indexOf(".git");
    const whole = at === -1 ? target : parts.slice(0, at + 1).join(path.sep);
    if (closed.has(whole)) continue;
    closed.add(whole);
    const found = kind(whole);
    if (found !== null) args.push("--ro-bind", whole, whole);
    else if (at !== -1) {
      args.push("--tmpfs", whole, "--remount-ro", whole);
      made.push(whole);
    } else throw new Error(`The sandbox cannot keep ${target} from being made, so the command was not run.`);
  }
  for (const target of limits.unreadable) {
    const found = kind(target);
    if (found === "dir") args.push("--tmpfs", target, "--remount-ro", target);
    else if (found === "file") args.push("--ro-bind", "/dev/null", target);
  }
  return { args, made };
}

function kindOf(target: string): PathKind {
  try {
    const info = statSync(target);
    return info.isDirectory() ? "dir" : "file";
  } catch {
    return null;
  }
}

async function bubblewrap(): Promise<CommandSandbox | null> {
  const bwrap = BWRAP.find((file) => existsSync(file));
  // The test of the sandbox itself needs bash's /dev/tcp.
  if (!bwrap || !existsSync("/bin/bash")) return null;
  const runner: CommandSandbox = {
    name: "bubblewrap",
    holds: BUBBLEWRAP_HOLDS,
    experimental: true,
    wrap: async (command, limits) => {
      const real = await resolved(limits);
      // One folder per workspace, so what one command leaves in /tmp the next one finds.
      const tmp = path.join(os.tmpdir(), `neobot-sandbox-${os.userInfo().uid}-${createHash("sha256").update(real.writable.join("\0")).digest("hex").slice(0, 12)}`);
      await mkdir(tmp, { recursive: true, mode: 0o700 });
      const { args, made } = bubblewrapArgs(real, tmp, kindOf);
      return {
        file: bwrap,
        args: [...args, "--", "/bin/bash", "-c", command],
        // Only the empty folder a mount needed is taken away; anything else there is not this sandbox's.
        done: async () => void (await Promise.all(made.map((dir) => rmdir(dir).catch(() => {})))),
      };
    },
  };
  return (await holdsUp(runner)) ? runner : null;
}

/**
 * Whether a sandbox holds on this computer what it is for: a command in it writes where it may,
 * and can neither write elsewhere or among git's hooks, nor read what it may not; and a server
 * listening on this computer is out of its reach, or in it for a sandbox that leaves a command
 * this computer's own network. A sandbox that fails any of it is not used.
 */
export async function holdsUp(runner: CommandSandbox, reachesThisComputer = false): Promise<boolean> {
  const server = createServer();
  let inside: string | null = null;
  let outside: string | null = null;
  try {
    inside = await mkdtemp(path.join(os.tmpdir(), "neobot-probe-"));
    // Temporary folders are writable in a sandbox, so "elsewhere" has to be somewhere that is not one.
    outside = await mkdtemp(path.join(os.homedir(), ".neobot-probe-"));
    const secret = path.join(outside, "secret");
    await mkdir(path.join(inside, ".git", "hooks"), { recursive: true });
    await mkdir(secret);
    await writeFile(path.join(secret, "key"), "kept");
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    // mkdtemp's names are letters and digits after a prefix of ours: nothing in them needs more than quotes.
    const q = (...parts: string[]) => `'${path.join(...parts)}'`;
    const command = [
      `echo in > ${q(inside, "in")}`,
      `! (echo out > ${q(outside, "out")}) 2>/dev/null`,
      `! (echo git > ${q(inside, ".git", "hooks", "made")}) 2>/dev/null`,
      `! cat ${q(secret, "key")} 2>/dev/null`,
      `${reachesThisComputer ? "" : "! "}(exec 3<>/dev/tcp/127.0.0.1/${port}) 2>/dev/null`,
      "echo HELD",
    ].join(" && ");
    const wrapped = await runner.wrap(command, { writable: [inside], protected: protectedPaths(inside), unreadable: [secret] });
    const result = await runProcess(wrapped.file, wrapped.args, { cwd: inside, timeoutMs: 15_000 }).finally(() => wrapped.done?.().catch(() => {}));
    return (
      result.code === 0 &&
      result.stdout.trim() === "HELD" &&
      existsSync(path.join(inside, "in")) &&
      !existsSync(path.join(outside, "out")) &&
      !existsSync(path.join(inside, ".git", "hooks", "made"))
    );
  } catch {
    return false;
  } finally {
    server.close();
    for (const dir of [inside, outside]) if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * What stays read-only inside a workspace: git runs hooks and obeys its config long after the
 * command that wrote them, and a `commondir` file tells it to take both from somewhere else.
 */
export function protectedPaths(workspace: string): string[] {
  return gitProtected(path.join(workspace, ".git"));
}

function gitProtected(gitDir: string): string[] {
  return [path.join(gitDir, "hooks"), path.join(gitDir, "config"), path.join(gitDir, "commondir")];
}

/**
 * A worktree keeps its commits in the repository it was made from, so a command there may write
 * to that repository's git directory, under the same exceptions. The worktree's `.git` file and
 * its own `commondir` say where that directory is, and stay as they were made.
 */
export function worktreeLimits(worktree: { path: string; gitDir: string; commonDir: string }): { writable: string[]; protected: string[] } {
  return {
    writable: [worktree.commonDir],
    protected: [
      path.join(worktree.path, ".git"),
      ...gitProtected(worktree.commonDir),
      path.join(worktree.gitDir, "commondir"),
      path.join(worktree.gitDir, "config.worktree"),
    ],
  };
}

/** A path with its links followed as far as it exists, so a rule for a file not made yet still names where it would be. */
async function realish(target: string): Promise<string> {
  const missing: string[] = [];
  for (let current = path.resolve(target); ; current = path.dirname(current)) {
    const real = await realpath(current).catch(() => null);
    if (real !== null) return path.join(real, ...missing);
    if (path.dirname(current) === current) return target;
    missing.unshift(path.basename(current));
  }
}

// Seatbelt matches the paths a process really opens, and on macOS /tmp and /var are links into /private.
async function resolved(limits: SandboxLimits): Promise<SandboxLimits> {
  const real = (paths: string[]) => Promise.all(paths.map(realish));
  return { writable: await real(limits.writable), protected: await real(limits.protected), unreadable: await real(limits.unreadable) };
}

/**
 * A Seatbelt profile: everything is refused unless allowed below. Reading is allowed
 * everywhere but the credentials; writing only in the given folders and the temporary ones;
 * the network only to and from this computer. Paths are passed as parameters, never written
 * into the profile, so a folder name cannot change the rules.
 */
export function seatbeltProfile(limits: SandboxLimits): { profile: string; params: [string, string][] } {
  const params: [string, string][] = [];
  const param = (prefix: string, value: string) => {
    const key = `${prefix}_${params.length}`;
    params.push([key, value]);
    return `(subpath (param "${key}"))`;
  };
  const list = (prefix: string, paths: string[]) => paths.map((p) => param(prefix, p)).join(" ");
  const temporary = ["/private/tmp", "/private/var/tmp", "/private/var/folders"];

  const rules = [
    "(version 1)",
    "(deny default)",
    "(allow process-exec)",
    "(allow process-fork)",
    "(allow signal (target same-sandbox))",
    "(allow process-info* (target same-sandbox))",
    "(allow sysctl-read)",
    "(allow file-read*)",
    `(allow file-write* ${list("WRITABLE", [...limits.writable, ...temporary])})`,
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/[0-9]+$") (regex #"^/dev/ttys[0-9]+$") (literal "/dev/ptmx"))',
    '(allow file-ioctl (literal "/dev/null") (literal "/dev/tty") (literal "/dev/ptmx") (regex #"^/dev/ttys[0-9]+$") (literal "/dev/dtracehelper"))',
    "(allow pseudo-tty)",
    "(allow ipc-posix-shm*)",
    "(allow ipc-posix-sem*)",
    "(allow user-preference-read)",
    // What ordinary programs ask the system for: user and group names, logging, preferences, file-change events.
    "(allow mach-lookup" +
      ' (global-name "com.apple.system.opendirectoryd.libinfo")' +
      ' (global-name "com.apple.system.DirectoryService.libinfo_v1")' +
      ' (global-name "com.apple.system.notification_center")' +
      ' (global-name "com.apple.system.logger")' +
      ' (global-name "com.apple.logd")' +
      ' (global-name "com.apple.cfprefsd.daemon")' +
      ' (global-name "com.apple.cfprefsd.agent")' +
      ' (global-name "com.apple.bsd.dirhelper")' +
      ' (global-name "com.apple.FSEvents")' +
      ' (global-name "com.apple.trustd.agent")' +
      ' (global-name "com.apple.PowerManagement.control"))',
    // Test suites and dev servers talk to themselves; nothing else is reachable.
    '(allow network-bind network-inbound (local ip "localhost:*"))',
    '(allow network-outbound (remote ip "localhost:*"))',
    `(allow network-bind network-outbound (subpath "/private/tmp") (subpath "/private/var/folders") ${list("SOCKETS", limits.writable)})`,
    "(allow system-socket)",
  ];
  if (limits.protected.length > 0) rules.push(`(deny file-write* ${list("PROTECTED", limits.protected)})`);
  if (limits.unreadable.length > 0) rules.push(`(deny file-read* ${list("UNREADABLE", limits.unreadable)})`);
  return { profile: rules.join("\n"), params };
}
