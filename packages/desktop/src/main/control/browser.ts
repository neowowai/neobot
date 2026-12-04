import type { BrowserControl, BrowserTarget, ScrollDirection, ToolOutput } from "@neobot/host";
import { ToolError } from "@neobot/host";
import type { WebContents } from "electron";
import { browserKey } from "./keys";
import pageAgent from "./page-agent.js?raw";

/** The isolated world page-agent.js runs in; any id from 1 to 2^29 that the app uses for nothing else. */
const AGENT_WORLD = 7411;

const LOAD_TIMEOUT_MS = 30_000;
const SETTLE_TIMEOUT_MS = 10_000;
const INPUT_TIMEOUT_MS = 3_000;
const CAPTURE_TIMEOUT_MS = 6_000;
/** The page comes back after every action, so it is kept shorter than a snapshot the model asks for. */
const ACTION_OUTLINE_CHARS = 12_000;
const SNAPSHOT_OUTLINE_CHARS = 60_000;
const MAX_SCREENSHOT_EDGE = 1568;

interface PageSnapshot {
  url: string;
  title: string;
  outline: string;
  omitted: number;
  viewport: { width: number; height: number };
  scrollY: number;
  pageHeight: number;
}

type PageCommand =
  | { op: "snapshot"; maxChars: number }
  | { op: "locate"; ref: string }
  | { op: "prepare"; ref: string | null; clear: boolean; text: string }
  | { op: "scroll"; target: BrowserTarget | null; dx: number; dy: number }
  | { op: "view" };

export interface BrowserHost {
  /** Makes the window show the browser, so the page has a size and is painted. */
  reveal(): void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | "timeout"> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const STALE = "That ref is not in the page any more. Refs only last until the page changes: call browser_snapshot and use the new ones.";

/**
 * Drives the page in the window's built-in browser for the agent. Input goes through the
 * DevTools protocol, so it arrives as real mouse and key events without the page needing the
 * keyboard focus, and the user can keep typing elsewhere in the window meanwhile.
 */
export class ElectronBrowserControl implements BrowserControl {
  private guest: WebContents | null = null;
  private host: BrowserHost | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private dialogs: string[] = [];

  /** Called when the window's browser panel has a page; the latest one wins. */
  attach(guest: WebContents, host: BrowserHost): void {
    this.guest = guest;
    this.host = host;
    guest.once("destroyed", () => {
      if (this.guest === guest) this.guest = null;
    });
  }

  currentURL(): string | null {
    const guest = this.guest;
    return guest && !guest.isDestroyed() ? guest.getURL() || null : null;
  }

  navigate(url: string, signal?: AbortSignal): Promise<string> {
    return this.exclusive(signal, async (guest) => {
      this.host?.reveal();
      const loaded = await withTimeout(
        guest.loadURL(url).then(
          () => null,
          (err: Error & { code?: string; errno?: number }) => err,
        ),
        LOAD_TIMEOUT_MS,
      );
      // ERR_ABORTED (-3): the load was replaced by a redirect made in script, or turned into a download.
      if (loaded instanceof Error && loaded.errno !== -3) {
        throw new ToolError(`Could not load ${url}: ${loaded.code ?? loaded.message}`);
      }
      await this.settle(guest, signal);
      const note = loaded === "timeout" ? `The page was still loading after ${LOAD_TIMEOUT_MS / 1000} seconds; this is what it shows so far.\n` : "";
      return note + (await this.describe(guest, ACTION_OUTLINE_CHARS));
    });
  }

  snapshot(signal?: AbortSignal): Promise<string> {
    return this.exclusive(signal, (guest) => this.describe(guest, SNAPSHOT_OUTLINE_CHARS));
  }

  click(target: BrowserTarget, options: { button: "left" | "right" | "middle"; double: boolean }, signal?: AbortSignal): Promise<string> {
    return this.exclusive(signal, async (guest) => {
      const point = await this.pointOf(guest, target);
      await this.withInput(guest, async (send) => {
        await this.clickAt(send, point.x, point.y, options.button, options.double ? 2 : 1);
      });
      await this.settle(guest, signal);
      const note = point.coveredBy ? `Note: something else was in front of that element where it was clicked (${point.coveredBy}).\n` : "";
      return note + (await this.describe(guest, ACTION_OUTLINE_CHARS));
    });
  }

  type(target: BrowserTarget | null, text: string, options: { clear: boolean; submit: boolean }, signal?: AbortSignal): Promise<string> {
    return this.exclusive(signal, async (guest) => {
      const ref = target && "ref" in target ? target.ref : null;
      let note = "";
      await this.withInput(guest, async (send) => {
        if (target) {
          const point = await this.pointOf(guest, target);
          if (point.tag !== "SELECT") await this.clickAt(send, point.x, point.y, "left", 1);
        }
        const prepared = await this.page<{
          error?: string;
          options?: string[];
          tag?: string;
          chose?: string;
          empty?: boolean;
        }>(guest, { op: "prepare", ref, clear: options.clear, text });
        if (prepared.error === "stale") throw new ToolError(STALE);
        if (prepared.error === "nofocus") throw new ToolError("Nothing in the page has focus. Give the ref of the field to type into.");
        if (prepared.error === "nooption") throw new ToolError(`That dropdown has no option "${text}". Its options: ${(prepared.options ?? []).join(", ")}.`);
        if (prepared.error === "noteditable") throw new ToolError(`That element (${prepared.tag}) is not a field text can be typed into. Click it instead.`);
        if (prepared.error === "readonly") throw new ToolError("That field is disabled or read-only.");
        if (prepared.chose !== undefined) {
          note = `Chose "${prepared.chose}".\n`;
        } else if (text !== "") {
          await send("Input.insertText", { text });
        } else if (options.clear && prepared.empty === false) {
          await this.sendKey(send, "Backspace");
        }
        if (options.submit) await this.sendKey(send, "Enter");
      });
      await this.settle(guest, signal);
      return note + (await this.describe(guest, ACTION_OUTLINE_CHARS));
    });
  }

  pressKey(key: string, signal?: AbortSignal): Promise<string> {
    return this.exclusive(signal, async (guest) => {
      await this.withInput(guest, (send) => this.sendKey(send, key));
      await this.settle(guest, signal);
      return this.describe(guest, ACTION_OUTLINE_CHARS);
    });
  }

  scroll(direction: ScrollDirection, pixels: number, target: BrowserTarget | null, signal?: AbortSignal): Promise<string> {
    return this.exclusive(signal, async (guest) => {
      const dx = direction === "left" ? -pixels : direction === "right" ? pixels : 0;
      const dy = direction === "up" ? -pixels : direction === "down" ? pixels : 0;
      const result = await this.page<{ error?: string; moved?: boolean }>(guest, { op: "scroll", target, dx, dy });
      if (result.error === "stale") throw new ToolError(STALE);
      await sleep(300);
      const note = result.moved ? "" : `Nothing scrolled: it is already as far ${direction} as it goes.\n`;
      return note + (await this.describe(guest, ACTION_OUTLINE_CHARS));
    });
  }

  screenshot(signal?: AbortSignal): Promise<ToolOutput> {
    return this.exclusive(signal, async (guest) => {
      await this.ensureVisible(guest);
      let image = await withTimeout(guest.capturePage(), CAPTURE_TIMEOUT_MS);
      if (image === "timeout" || image.isEmpty()) {
        this.host?.reveal();
        await sleep(500);
        image = await withTimeout(guest.capturePage(), CAPTURE_TIMEOUT_MS);
      }
      if (image === "timeout" || image.isEmpty()) {
        throw new ToolError("The browser could not be captured. NeoBot's window has to be open and showing the Browser panel.");
      }
      const view = await this.page<{ width: number; height: number }>(guest, { op: "view" });
      // One image pixel per CSS pixel, so a point in the picture is the point browser_click takes.
      const scale = Math.min(1, MAX_SCREENSHOT_EDGE / Math.max(view.width, view.height, 1));
      const width = Math.max(1, Math.round(view.width * scale));
      const height = Math.max(1, Math.round(view.height * scale));
      const sized = image.resize({ width, height, quality: "good" });
      const scaled = scale < 1 ? ` The picture is ${width}×${height}: multiply its coordinates by ${(1 / scale).toFixed(3)} for browser_click.` : "";
      return {
        text: `Screenshot of ${guest.getURL()}, ${view.width}×${view.height} CSS pixels.${scaled}`,
        images: [{ mediaType: "image/jpeg", data: sized.toJPEG(72).toString("base64") }],
      };
    });
  }

  /** One action at a time: two tasks driving the same page at once would only confuse each other. */
  private exclusive<T>(signal: AbortSignal | undefined, action: (guest: WebContents) => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      if (signal?.aborted) throw new ToolError("Interrupted by the user before this ran.");
      const guest = await this.ready();
      this.dialogs = [];
      return action(guest);
    });
    this.queue = run.catch(() => {});
    return run;
  }

  private async ready(): Promise<WebContents> {
    for (let waited = 0; ; waited += 100) {
      const guest = this.guest;
      if (guest && !guest.isDestroyed()) return guest;
      if (waited === 0) this.host?.reveal();
      if (waited >= 3000) throw new ToolError("NeoBot's window is closed, so its browser cannot be used. Ask the user to open the window.");
      await sleep(100);
    }
  }

  /** A page laid out at no size has nothing to click; the panel is opened and given a moment. */
  private async ensureVisible(guest: WebContents): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt++) {
      const view = await this.page<{ width: number; height: number; visible: boolean }>(guest, { op: "view" }).catch(() => null);
      if (view && view.width >= 50 && view.height >= 50) return;
      if (attempt === 0) this.host?.reveal();
      await sleep(100);
    }
    throw new ToolError("The Browser panel is not showing, so the page has no size to click in. Ask the user to open NeoBot's window.");
  }

  private async page<T>(guest: WebContents, command: PageCommand): Promise<T> {
    const code = `(${pageAgent})(${JSON.stringify(command)})`;
    const result = await withTimeout(guest.executeJavaScriptInIsolatedWorld(AGENT_WORLD, [{ code }]), SETTLE_TIMEOUT_MS);
    if (result === "timeout") throw new ToolError("The page did not answer; it may be busy or showing a dialog.");
    return result as T;
  }

  private async pointOf(guest: WebContents, target: BrowserTarget): Promise<{ x: number; y: number; tag: string; coveredBy: string | null }> {
    await this.ensureVisible(guest);
    if (!("ref" in target)) return { x: target.x, y: target.y, tag: "", coveredBy: null };
    const found = await this.page<{ error?: string; x: number; y: number; tag: string; coveredBy: string | null }>(guest, { op: "locate", ref: target.ref });
    if (found.error === "stale") throw new ToolError(STALE);
    if (found.error === "hidden") throw new ToolError("That element has no size on the page right now, so it cannot be clicked. Take a new snapshot.");
    // Scrolling it into view may still be animating.
    await sleep(60);
    return found;
  }

  /**
   * Attaches the DevTools protocol for the length of one action. While attached, a dialog the
   * page opens (alert, confirm, a leave-page question) is accepted and reported, since it
   * would otherwise block the page until someone answered it.
   */
  private async withInput(guest: WebContents, action: (send: Send) => Promise<void>): Promise<void> {
    const debug = guest.debugger;
    try {
      debug.attach("1.3");
    } catch {
      throw new ToolError("The page's developer tools are open, and NeoBot cannot control a page while they are. Ask the user to close them.");
    }
    const onMessage = (_event: unknown, method: string, params: { message?: string; type?: string }) => {
      if (method !== "Page.javascriptDialogOpening") return;
      this.dialogs.push(`${params.type ?? "dialog"}: ${JSON.stringify(String(params.message ?? "").slice(0, 300))}`);
      void debug.sendCommand("Page.handleJavaScriptDialog", { accept: true }).catch(() => {});
    };
    debug.on("message", onMessage);
    const send: Send = async (method, params) => {
      // A click that opens a dialog or starts a navigation may never be acknowledged.
      await withTimeout(debug.sendCommand(method, params).catch(() => {}), INPUT_TIMEOUT_MS);
    };
    try {
      await debug.sendCommand("Page.enable");
      await debug.sendCommand("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
      await action(send);
      await sleep(120);
    } finally {
      debug.removeListener("message", onMessage);
      try {
        debug.detach();
      } catch {
        // Already detached: the page went away, or the user opened its developer tools.
      }
    }
  }

  private async clickAt(send: Send, x: number, y: number, button: "left" | "right" | "middle", count: number): Promise<void> {
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    for (let n = 1; n <= count; n++) {
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button, clickCount: n });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button, clickCount: n });
    }
  }

  private async sendKey(send: Send, combo: string): Promise<void> {
    const key = browserKey(combo);
    if (!key) throw new ToolError(`"${combo}" is not a key. Use names such as Enter, Escape, Tab, ArrowDown, PageDown, or a combination such as Meta+A.`);
    const { text, commands, ...rest } = key;
    await send("Input.dispatchKeyEvent", { type: text === undefined ? "rawKeyDown" : "keyDown", ...rest, ...(text === undefined ? {} : { text }), commands });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...rest });
  }

  /** Waits for a navigation the action started, and for the page to react. */
  private async settle(guest: WebContents, signal?: AbortSignal): Promise<void> {
    await sleep(250);
    const deadline = Date.now() + SETTLE_TIMEOUT_MS;
    while (!guest.isDestroyed() && guest.isLoadingMainFrame() && Date.now() < deadline && !signal?.aborted) await sleep(100);
    await sleep(150);
  }

  private async describe(guest: WebContents, maxChars: number): Promise<string> {
    const page = await this.page<PageSnapshot>(guest, { op: "snapshot", maxChars });
    const lines = [`Page: ${page.title || "(no title)"}`, `URL: ${page.url}`];
    const { width, height } = page.viewport;
    const below = page.pageHeight > page.scrollY + height + 1;
    lines.push(
      `Viewport: ${width}×${height} CSS pixels, scrolled to ${page.scrollY} of ${page.pageHeight}` +
        (below ? "; the outline also covers what is below" : ""),
    );
    for (const dialog of this.dialogs) lines.push(`The page showed a dialog, which was accepted: ${dialog}`);
    this.dialogs = [];
    lines.push("", page.outline || "(The page shows nothing that can be read as text.)");
    if (page.omitted > 0) {
      lines.push(`[… ${page.omitted} more lines were left out. ${maxChars < SNAPSHOT_OUTLINE_CHARS ? "browser_snapshot returns more of the page." : "Scroll or search the page for the rest."}]`);
    }
    return lines.join("\n");
  }
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<void>;
