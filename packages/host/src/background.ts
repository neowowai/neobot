import { type ChildProcess, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { killTree, treeOptions } from "./shell";

const MAX_JOBS = 8;
/** Output kept for a job nobody has read yet; older output is dropped first. */
const MAX_UNREAD_CHARS = 200_000;

interface Job {
  id: string;
  command: string;
  child: ChildProcess;
  unread: string;
  dropped: boolean;
  /** Null while it runs. */
  code: number | null;
  ended: boolean;
  done: Promise<void>;
}

export interface JobStatus {
  id: string;
  command: string;
  running: boolean;
  code: number | null;
}

/** Output a job has produced since it was last read, and how the job stands. */
export interface JobOutput extends JobStatus {
  text: string;
  /** Some output between the last read and this one was more than is kept, and is gone. */
  dropped: boolean;
}

/** A session's commands that keep running after the tool call that started them: servers, watchers, long builds. */
export class BackgroundJobs {
  private readonly jobs = new Map<string, Job>();
  private started = 0;

  /** Starts `file` and returns its job's id. Throws when too many are already running. */
  start(command: string, file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv; onEnd?: () => unknown }): string {
    if (this.list().filter((j) => j.running).length >= MAX_JOBS) {
      throw new Error(`${MAX_JOBS} background commands are already running. Stop one with bash_stop first.`);
    }
    const id = `bg${++this.started}`;
    const child = spawn(file, args, { cwd: options.cwd, env: options.env, ...treeOptions(), stdio: ["ignore", "pipe", "pipe"] });
    const job: Job = { id, command, child, unread: "", dropped: false, code: null, ended: false, done: Promise.resolve() };
    const collect = () => {
      const decoder = new StringDecoder("utf8");
      return (chunk: Buffer) => {
        job.unread += decoder.write(chunk);
        if (job.unread.length > MAX_UNREAD_CHARS) {
          job.unread = job.unread.slice(-MAX_UNREAD_CHARS);
          job.dropped = true;
        }
      };
    };
    child.stdout?.on("data", collect());
    child.stderr?.on("data", collect());
    job.done = new Promise((resolve) => {
      const end = (code: number | null, note?: string) => {
        if (job.ended) return;
        job.ended = true;
        job.code = code;
        if (note) job.unread += note;
        void Promise.resolve(options.onEnd?.()).catch(() => {});
        resolve();
      };
      child.on("error", (err) => end(null, `\n[could not start: ${err.message}]`));
      child.on("close", (code) => end(code));
    });
    this.jobs.set(id, job);
    return id;
  }

  /** Waits until the job ends or `ms` pass, whichever is first. */
  async settle(id: string, ms: number): Promise<void> {
    const job = this.jobs.get(id);
    if (!job) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([job.done, new Promise<void>((resolve) => (timer = setTimeout(resolve, ms)))]);
    clearTimeout(timer);
  }

  /** What the job has printed since the last read; null for an id that was never given out. */
  read(id: string): JobOutput | null {
    const job = this.jobs.get(id);
    if (!job) return null;
    const output = { ...status(job), text: job.unread, dropped: job.dropped };
    job.unread = "";
    job.dropped = false;
    return output;
  }

  command(id: string): string | null {
    return this.jobs.get(id)?.command ?? null;
  }

  /** Stops a running job and waits for it to end. False when it was not running. */
  async stop(id: string): Promise<boolean> {
    const job = this.jobs.get(id);
    if (!job || job.ended) return false;
    killTree(job.child);
    await job.done;
    return true;
  }

  list(): JobStatus[] {
    return [...this.jobs.values()].map(status);
  }

  /** For shutdown and for a deleted session: nothing a session started outlives it. */
  stopAll(): void {
    for (const job of this.jobs.values()) if (!job.ended) killTree(job.child);
  }
}

function status(job: Job): JobStatus {
  return { id: job.id, command: job.command, running: !job.ended, code: job.code };
}
