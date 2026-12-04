import { execFile } from "node:child_process";
import { ClipboardItem, clipboard, desktopCapturer, nativeImage, screen, systemPreferences } from "electron";
import type { Capture, ComputerDriver, DesktopState, InputStep } from "./computer";
import macAgent from "./mac-agent.js?raw";

const AGENT_TIMEOUT_MS = 60_000;

function runAgent<T>(command: object, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", macAgent, JSON.stringify(command)],
      { timeout: AGENT_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, encoding: "utf8", signal },
      (error, stdout) => {
        if (error) return reject(new Error(`The system did not answer: ${error.message.split("\n")[0]}`));
        try {
          const answer = JSON.parse(stdout) as { ok: boolean; error?: string };
          if (!answer.ok) reject(new Error(answer.error ?? "The system refused."));
          else resolve(answer as T);
        } catch {
          reject(new Error("The system gave an answer that could not be read."));
        }
      },
    );
  });
}

function run(file: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 15_000 }, (error) => (error ? reject(error) : resolve()));
  });
}

/**
 * macOS through what ships with it and with Electron: osascript for the window list and input
 * events, `open` to start apps, desktopCapturer for the screen. Posting input needs the
 * Accessibility permission and capturing needs Screen Recording; macOS grants both to the app
 * that started these processes, which is NeoBot.
 */
export function createMacDriver(): ComputerDriver {
  return {
    selfPid: process.pid,
    permissions: () => ({
      screen: systemPreferences.getMediaAccessStatus("screen") === "granted",
      accessibility: systemPreferences.isTrustedAccessibilityClient(false),
    }),
    state: () => runAgent<DesktopState>({ op: "state" }),
    input: async (pid: number, steps: InputStep[], signal?: AbortSignal) => {
      const answer = await runAgent<{ stopped?: string }>({ op: "input", pid, steps }, signal);
      return { stopped: answer.stopped !== undefined };
    },
    open: (app) => run("/usr/bin/open", "bundleId" in app ? ["-b", app.bundleId] : ["-a", app.name]),
    displays: () => screen.getAllDisplays().map((d) => ({ id: String(d.id), ...d.bounds })),
    capture: async (display, width, height): Promise<Capture | null> => {
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width, height } });
      const source = sources.find((s) => s.display_id === display.id) ?? (sources.length === 1 ? sources[0] : undefined);
      if (!source || source.thumbnail.isEmpty()) return null;
      const size = source.thumbnail.getSize();
      const pixels = source.thumbnail.toBitmap();
      if (pixels.length !== size.width * size.height * 4) return null;
      return { pixels, width: size.width, height: size.height };
    },
    encode: (capture) => nativeImage.createFromBitmap(capture.pixels, { width: capture.width, height: capture.height }).toJPEG(75).toString("base64"),
    replaceClipboard: async (text) => {
      // Electron 45: a ClipboardItem from read() gives its data on request, so it is fetched before the clipboard changes.
      const saved: ConstructorParameters<typeof ClipboardItem>[0][] = [];
      for (const item of await clipboard.read().catch(() => [])) {
        const entry: ConstructorParameters<typeof ClipboardItem>[0] = {};
        for (const type of item.types) {
          const data = await item.getType(type).catch(() => null);
          if (data !== null) entry[type] = data;
        }
        if (Object.keys(entry).length > 0) saved.push(entry);
      }
      await clipboard.writeText(text);
      return async () => {
        if (saved.length === 0) clipboard.clear();
        else await clipboard.write(saved.map((entry) => new ClipboardItem(entry)));
      };
    },
  };
}
