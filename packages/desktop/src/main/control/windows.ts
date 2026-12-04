export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A window on screen, in global display points with the origin at the top left of the main display. */
export interface ScreenWindow extends Rect {
  pid: number;
  /** The owning process's name, in the system's language. */
  owner: string;
  bundleId: string;
  /** Its window level; ordinary windows are at 0, menus and the menu bar above. */
  layer: number;
}

/** What is on screen at one moment. */
export interface Scene {
  /** Front to back, as CGWindowList gives them. */
  windows: readonly ScreenWindow[];
  displays: readonly Rect[];
  /** Processes that are apps with windows and a Dock icon, as opposed to parts of the system. */
  apps: ReadonlySet<number>;
}

/**
 * Cursors, screen-sharing borders and annotation tools put see-through windows over the whole
 * screen at levels from kCGScreenSaverWindowLevel (1000) up.
 */
const OVERLAY_LEVEL = 1000;

/** kCGMainMenuWindowLevel: the level of the menu bar, which the WindowServer owns. */
const MENU_BAR_LEVEL = 24;

/** The save and open sheets of sandboxed apps are drawn by this system process on the app's behalf. */
const PANEL_SERVICE = "com.apple.appkit.xpc.openAndSavePanelService";
const PANEL_SERVICE_NAME = "Open and Save Panel Service";

export function isMenuBar(window: ScreenWindow): boolean {
  return window.layer === MENU_BAR_LEVEL && window.height <= 60;
}

function coversADisplay(window: Rect, displays: readonly Rect[]): boolean {
  return displays.some(
    (d) => window.x <= d.x && window.y <= d.y && window.x + window.width >= d.x + d.width && window.y + window.height >= d.y + d.height,
  );
}

/**
 * Whether a window hides what is behind it and takes the clicks made on it. Parts of the system
 * keep see-through windows over a whole display (the Dock does, at level 20, and so do
 * screen-sharing tools); those are treated as not there. Nothing in the window list says a
 * window is see-through, so this goes by who owns it and how much it covers.
 */
function isSolid(window: ScreenWindow, scene: Scene): boolean {
  if (window.width <= 0 || window.height <= 0 || window.layer >= OVERLAY_LEVEL) return false;
  return scene.apps.has(window.pid) || !coversADisplay(window, scene.displays);
}

/** Whether `window` is part of what the agent may see and touch while it works in the app `pid`. */
export function belongsTo(window: ScreenWindow, pid: number): boolean {
  return window.pid === pid || isMenuBar(window) || window.bundleId === PANEL_SERVICE || window.owner === PANEL_SERVICE_NAME;
}

/** The window a click at the point would land in. */
export function windowAt(scene: Scene, x: number, y: number): ScreenWindow | null {
  return (
    scene.windows.find((w) => isSolid(w, scene) && x >= w.x && x < w.x + w.width && y >= w.y && y < w.y + w.height) ?? null
  );
}

/** The app's frontmost ordinary window, which decides the display it is on. */
export function mainWindowOf(scene: Scene, pid: number): ScreenWindow | null {
  return scene.windows.find((w) => w.pid === pid && w.layer === 0 && w.width > 40 && w.height > 40) ?? null;
}

/**
 * Greys out, in a screenshot of `display`, every pixel that does not show a window belonging to
 * the app `pid`. `pixels` holds 4 bytes per pixel, `width` × `height` of them, covering the
 * display at `scale` image pixels per point. Windows are painted back to front, so a window of
 * another app hides the part of the app's window it covers. Returns whether anything of the
 * app is left to see.
 */
export function maskOtherApps(pixels: Buffer, width: number, height: number, display: Rect, scale: number, scene: Scene, pid: number): boolean {
  const visible = new Uint8Array(width * height);
  let shown = false;
  for (const window of [...scene.windows].reverse()) {
    if (!isSolid(window, scene)) continue;
    const left = Math.max(0, Math.round((window.x - display.x) * scale));
    const top = Math.max(0, Math.round((window.y - display.y) * scale));
    const right = Math.min(width, Math.round((window.x + window.width - display.x) * scale));
    const bottom = Math.min(height, Math.round((window.y + window.height - display.y) * scale));
    if (right <= left || bottom <= top) continue;
    const value = belongsTo(window, pid) ? 1 : 0;
    if (window.pid === pid) shown = true;
    for (let row = top; row < bottom; row++) visible.fill(value, row * width + left, row * width + right);
  }
  for (let i = 0; i < visible.length; i++) {
    if (visible[i] === 1) continue;
    const at = i * 4;
    pixels[at] = 0x8a;
    pixels[at + 1] = 0x8a;
    pixels[at + 2] = 0x8a;
    pixels[at + 3] = 0xff;
  }
  return shown;
}

/**
 * How much to scale a screenshot down before sending it. Claude's computer-use guidance
 * (computer_20250124) is to stay within about 1568 pixels on the long edge and 1.15
 * megapixels; the API scales larger pictures down itself, which would put the model's
 * coordinates off.
 */
export function screenshotScale(width: number, height: number): number {
  return Math.min(1, 1568 / Math.max(width, height), Math.sqrt(1_150_000 / (width * height)));
}
