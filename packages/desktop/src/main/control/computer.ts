import type { ComputerAction, ComputerControl, ToolOutput } from "@neobot/host";
import { ToolError } from "@neobot/host";
import { macKey, parseCombo } from "./keys";
import { belongsTo, mainWindowOf, maskOtherApps, type Rect, type Scene, type ScreenWindow, screenshotScale, windowAt } from "./windows";

export interface RunningApp {
  pid: number;
  /** As the system shows it, in the system's language. */
  name: string;
  /** The app file's name without `.app`, which is usually its English name. */
  fileName: string;
  bundleId: string;
  hidden: boolean;
}

export interface DesktopState {
  frontPid: number | null;
  apps: RunningApp[];
  windows: ScreenWindow[];
}

export type InputStep =
  | { t: "move" | "down" | "up" | "drag"; x: number; y: number; button?: "left" | "right" | "middle"; count?: number }
  | { t: "scroll"; dx: number; dy: number }
  | { t: "key"; code: number; flags: number }
  | { t: "sleep"; ms: number };

export interface Capture {
  /** 4 bytes per pixel. */
  pixels: Buffer;
  width: number;
  height: number;
}

export interface DisplayInfo extends Rect {
  id: string;
}

/** Everything the controller asks of the operating system, so tests can stand in for it. */
export interface ComputerDriver {
  readonly selfPid: number;
  /** Whether the user has let this app record the screen and post input events. */
  permissions(): { screen: boolean; accessibility: boolean };
  state(): Promise<DesktopState>;
  /** Posts the steps while the app `pid` stays frontmost; `stopped` says another app came to the front. */
  input(pid: number, steps: InputStep[], signal?: AbortSignal): Promise<{ stopped: boolean }>;
  /** Starts an app, or brings a running one to the front. Rejects when there is no such app. */
  open(app: { bundleId: string } | { name: string }): Promise<void>;
  displays(): DisplayInfo[];
  /** A picture of the display, about `width` × `height` pixels; null when the screen cannot be recorded. */
  capture(display: DisplayInfo, width: number, height: number): Promise<Capture | null>;
  /** JPEG as base64. */
  encode(capture: Capture): string;
  /** Puts `text` on the clipboard and returns a function that puts back what was there. */
  replaceClipboard(text: string): Promise<() => Promise<void>>;
}

interface View {
  pid: number;
  display: Rect;
  /** Screenshot pixels per display point. */
  scale: number;
}

const SCREEN_HELP =
  "NeoBot is not allowed to record the screen, so it cannot see apps. The user can allow it in System Settings → " +
  "Privacy & Security → Screen & System Audio Recording (NeoBot's Settings → Computer use walks through it), then restart NeoBot.";
const ACCESSIBILITY_HELP =
  "NeoBot is not allowed to control the computer, so it cannot click or type in apps. The user can allow it in System " +
  "Settings → Privacy & Security → Accessibility (NeoBot's Settings → Computer use walks through it).";

const POINTER_BUTTONS = { left_click: "left", double_click: "left", triple_click: "left", right_click: "right", middle_click: "middle" } as const;
const CLICK_COUNTS: Record<string, number> = { double_click: 2, triple_click: 3 };

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

function displayName(app: RunningApp): string {
  return app.fileName && app.fileName !== app.name ? `${app.fileName} (${app.name})` : app.name;
}

/**
 * Shortcuts the system answers whatever app is in front: they would take the agent out of the
 * app it was approved for (app switcher, Spotlight, another Space), or end the session (log out,
 * lock, force quit).
 */
function isSystemShortcut(combo: string): boolean {
  const parsed = parseCombo(combo);
  if (!parsed) return false;
  const has = (m: "meta" | "control" | "alt" | "shift") => parsed.modifiers.includes(m);
  if (parsed.key === "tab" && has("meta")) return true;
  if (parsed.key === "space" && (has("meta") || has("control"))) return true;
  if (parsed.key === "q" && has("meta") && (has("shift") || has("control"))) return true;
  if (parsed.key === "escape" && has("meta") && has("alt")) return true;
  return parsed.key.startsWith("arrow") && has("control");
}

/**
 * Lets the agent work in one app at a time on a Mac. Each call names the app; it is brought to
 * the front, input is posted only while it stays there and only at points inside its own
 * windows, and the screenshot that comes back shows nothing of any other app.
 */
export class MacComputerControl implements ComputerControl {
  private readonly views = new Map<string, View>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly driver: ComputerDriver) {}

  async apps(): Promise<string> {
    const state = await this.driver.state();
    const listed = state.apps.filter((a) => a.pid !== this.driver.selfPid);
    if (listed.length === 0) return "No apps are open.";
    const front = listed.find((a) => a.pid === state.frontPid);
    const rest = listed.filter((a) => a !== front).sort((a, b) => displayName(a).localeCompare(displayName(b)));
    return [...(front ? [`${displayName(front)} — frontmost`] : []), ...rest.map((a) => `${displayName(a)}${a.hidden ? " — hidden" : ""}`)].join("\n");
  }

  act(sessionId: string, action: ComputerAction, signal?: AbortSignal): Promise<ToolOutput> {
    const run = this.queue.then(() => this.perform(sessionId, action, signal));
    this.queue = run.catch(() => {});
    return run;
  }

  private async perform(sessionId: string, action: ComputerAction, signal?: AbortSignal): Promise<ToolOutput> {
    if (signal?.aborted) throw new ToolError("Interrupted by the user before this ran.");
    const allowed = this.driver.permissions();
    if (!allowed.screen) throw new ToolError(SCREEN_HELP);
    const acts = action.action !== "open" && action.action !== "screenshot" && action.action !== "wait";
    if (acts && !allowed.accessibility) throw new ToolError(ACCESSIBILITY_HELP);

    const app = await this.bringToFront(action, signal);
    let note = "";
    if (action.action === "wait") {
      await sleep((action.duration ?? 1) * 1000, signal);
    } else if (acts) {
      const steps = this.stepsFor(sessionId, app, action, await this.scene());
      // Text is pasted: key events could only type what the current keyboard layout has keys for.
      const restoreClipboard = action.action === "type" ? await this.driver.replaceClipboard(action.text ?? "") : null;
      try {
        const { stopped } = await this.driver.input(app.pid, steps, signal);
        if (stopped) note = "Another app came to the front while this ran, so the rest of it was not sent. ";
      } finally {
        if (restoreClipboard) {
          await sleep(250);
          await restoreClipboard().catch(() => {});
        }
      }
      await sleep(action.action === "mouse_move" ? 150 : 500, signal);
    }
    return this.screenshot(sessionId, app, note);
  }

  private async scene(): Promise<Scene & { state: DesktopState }> {
    const state = await this.driver.state();
    return { state, windows: state.windows, displays: this.driver.displays(), apps: new Set(state.apps.map((a) => a.pid)) };
  }

  private find(state: DesktopState, name: string): RunningApp | null {
    const wanted = name.trim().toLowerCase().replace(/\.app$/, "");
    return state.apps.find((a) => [a.name, a.fileName, a.bundleId].some((n) => n.toLowerCase() === wanted)) ?? null;
  }

  private async bringToFront(action: ComputerAction, signal?: AbortSignal): Promise<RunningApp> {
    let state = await this.driver.state();
    let app = this.find(state, action.app);
    if (!app && action.action !== "open") {
      const open = state.apps.filter((a) => a.pid !== this.driver.selfPid).map(displayName).join(", ");
      throw new ToolError(`${action.app} is not open. Open apps: ${open || "none"}. Use the action "open" to start an app.`);
    }
    if (app?.pid === this.driver.selfPid) throw new ToolError("NeoBot does not operate its own window.");
    if (app && state.frontPid === app.pid && !app.hidden && action.action !== "open") return app;

    try {
      await this.driver.open(app?.bundleId ? { bundleId: app.bundleId } : { name: app?.fileName || action.app });
    } catch {
      throw new ToolError(`There is no app named ${action.app} on this computer. computer_apps lists the ones that are open.`);
    }
    for (let waited = 0; waited < 8000 && !signal?.aborted; waited += 200) {
      await sleep(200, signal);
      state = await this.driver.state();
      app = this.find(state, action.app);
      if (app?.pid === this.driver.selfPid) throw new ToolError("NeoBot does not operate its own window.");
      if (app && state.frontPid === app.pid) return app;
    }
    throw new ToolError(`${action.app} did not come to the front. Something else may be holding the screen, such as a system dialog.`);
  }

  /** A point of the latest screenshot as a point on the display, refused unless it lies in the app's own windows. */
  private toScreen(view: View, app: RunningApp, scene: Scene, point: number[]): { x: number; y: number } {
    const x = view.display.x + (point[0] ?? 0) / view.scale;
    const y = view.display.y + (point[1] ?? 0) / view.scale;
    const inDisplay = x >= view.display.x && y >= view.display.y && x < view.display.x + view.display.width && y < view.display.y + view.display.height;
    if (!inDisplay) throw new ToolError(`(${point.join(", ")}) is outside the screenshot.`);
    const window = windowAt(scene, x, y);
    if (!window || !belongsTo(window, app.pid)) {
      const over = window ? `over ${window.owner}` : "over the desktop";
      throw new ToolError(`(${point.join(", ")}) is not in ${app.name}: that point is ${over}. Only ${app.name}'s own windows and the menu bar can be clicked. Take a screenshot to see where they are.`);
    }
    return { x, y };
  }

  private stepsFor(sessionId: string, app: RunningApp, action: ComputerAction, scene: Scene): InputStep[] {
    if (action.action === "key") {
      const combo = action.text ?? "";
      if (isSystemShortcut(combo)) throw new ToolError(`${combo} is a system shortcut that leaves ${app.name}, so it is not sent.`);
      const key = macKey(combo);
      if (!key) throw new ToolError(`"${combo}" is not a key. Use names such as Return, Escape, Tab, Down, or a combination such as cmd+s.`);
      return [{ t: "key", ...key }];
    }
    if (action.action === "type") {
      const paste = macKey("cmd+v");
      return paste ? [{ t: "key", ...paste }] : [];
    }

    const view = this.views.get(sessionId);
    if (!view || view.pid !== app.pid) throw new ToolError(`Look first: take a screenshot of ${app.name}, then use coordinates from it.`);
    const at = this.toScreen(view, app, scene, action.coordinate ?? []);
    switch (action.action) {
      case "mouse_move":
        return [{ t: "move", ...at }];
      case "scroll": {
        const amount = action.scroll_amount ?? 5;
        const dx = action.scroll_direction === "left" ? amount : action.scroll_direction === "right" ? -amount : 0;
        const dy = action.scroll_direction === "up" ? amount : action.scroll_direction === "down" ? -amount : 0;
        return [{ t: "move", ...at }, { t: "sleep", ms: 40 }, { t: "scroll", dx, dy }];
      }
      case "left_click_drag": {
        const from = this.toScreen(view, app, scene, action.start_coordinate ?? []);
        const steps: InputStep[] = [{ t: "move", ...from }, { t: "sleep", ms: 40 }, { t: "down", ...from, button: "left", count: 1 }, { t: "sleep", ms: 120 }];
        for (let i = 1; i <= 10; i++) {
          steps.push({ t: "drag", x: from.x + ((at.x - from.x) * i) / 10, y: from.y + ((at.y - from.y) * i) / 10, button: "left" }, { t: "sleep", ms: 20 });
        }
        steps.push({ t: "sleep", ms: 120 }, { t: "up", ...at, button: "left", count: 1 });
        return steps;
      }
      default: {
        const button = POINTER_BUTTONS[action.action as keyof typeof POINTER_BUTTONS];
        const steps: InputStep[] = [{ t: "move", ...at }, { t: "sleep", ms: 40 }];
        for (let count = 1; count <= (CLICK_COUNTS[action.action] ?? 1); count++) {
          steps.push({ t: "down", ...at, button, count }, { t: "up", ...at, button, count });
        }
        return steps;
      }
    }
  }

  private async screenshot(sessionId: string, app: RunningApp, note: string): Promise<ToolOutput> {
    const scene = await this.scene();
    const displays = this.driver.displays();
    const main = mainWindowOf(scene, app.pid);
    const display =
      (main && displays.find((d) => main.x + main.width / 2 >= d.x && main.x + main.width / 2 < d.x + d.width && main.y + main.height / 2 >= d.y && main.y + main.height / 2 < d.y + d.height)) ??
      displays[0];
    if (!display) throw new ToolError("No display was found.");
    const scale = screenshotScale(display.width, display.height);
    const capture = await this.driver.capture(display, Math.round(display.width * scale), Math.round(display.height * scale));
    if (!capture) throw new ToolError(SCREEN_HELP);
    const shown = maskOtherApps(capture.pixels, capture.width, capture.height, display, capture.width / display.width, scene, app.pid);
    this.views.set(sessionId, { pid: app.pid, display, scale: capture.width / display.width });
    const front = scene.state.frontPid === app.pid ? "" : `${app.name} is no longer in front. `;
    const empty = shown ? "" : `${app.name} has no window on this screen; it may need one opened from its menus. `;
    return {
      text: `${note}${front}${empty}Screenshot, ${capture.width}×${capture.height}: ${app.name} and the menu bar; everything else is greyed out.`,
      images: [{ mediaType: "image/jpeg", data: this.driver.encode(capture) }],
    };
  }
}
