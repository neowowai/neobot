import { spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { killTree, treeOptions } from "./shell";

export interface ProcessResult {
  /** stdout and stderr interleaved in arrival order. */
  output: string;
  stdout: string;
  code: number | null;
  timedOut: boolean;
  aborted: boolean;
  truncated: boolean;
}

export interface ProcessOptions {
  cwd: string;
  timeoutMs: number;
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
  maxBytes?: number;
  /** Called with stdout and stderr text as it arrives, kept or not. */
  onOutput?: (text: string) => void;
  /** Written to the program's standard input, which is then closed; without it there is none. */
  input?: string;
}

/** Runs a program so that a timeout or abort ends it and whatever it started. */
export function runProcess(file: string, args: string[], opts: ProcessOptions): Promise<ProcessResult> {
  const maxBytes = opts.maxBytes ?? 2_000_000;
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      ...treeOptions(),
      stdio: [opts.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    // A program that does not read its input closes it early; that is not a failure.
    child.stdin?.on("error", () => {});
    child.stdin?.end(opts.input);
    const combined: Buffer[] = [];
    const stdout: Buffer[] = [];
    let size = 0;
    let truncated = false;
    const collect = (sink: Buffer[] | null) => {
      const decoder = new StringDecoder("utf8");
      return (chunk: Buffer) => {
        if (opts.onOutput) opts.onOutput(decoder.write(chunk));
        keep(sink, chunk);
      };
    };
    const keep = (sink: Buffer[] | null, chunk: Buffer) => {
      const room = maxBytes - size;
      if (room <= 0) {
        truncated = true;
        return;
      }
      const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
      truncated ||= kept.length < chunk.length;
      size += kept.length;
      combined.push(kept);
      sink?.push(kept);
    };
    child.stdout?.on("data", collect(stdout));
    child.stderr?.on("data", collect(null));

    let timedOut = false;
    const killGroup = () => killTree(child);
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
    }, opts.timeoutMs);
    opts.signal?.addEventListener("abort", killGroup, { once: true });

    child.on("error", (err) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", killGroup);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", killGroup);
      resolve({
        output: Buffer.concat(combined).toString("utf8"),
        stdout: Buffer.concat(stdout).toString("utf8"),
        code,
        timedOut,
        aborted: opts.signal?.aborted ?? false,
        truncated,
      });
    });
  });
}
