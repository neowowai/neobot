import { execFile } from "node:child_process";
import path from "node:path";
import type { ComputerAction } from "@neobot/host";
import { describe, expect, it } from "vitest";
import { type Capture, type ComputerDriver, type DesktopState, type InputStep, MacComputerControl } from "../src/main/control/computer";
import { browserKey, macKey, parseCombo } from "../src/main/control/keys";
import { maskOtherApps, type Scene, type ScreenWindow, screenshotScale, windowAt } from "../src/main/control/windows";

describe("key combinations", () => {
  it("reads the spellings models use", () => {
    expect(parseCombo("cmd+shift+s")).toEqual({ modifiers: ["meta", "shift"], key: "s" });
    expect(parseCombo("Control+A")).toEqual({ modifiers: ["control"], key: "a" });
    expect(parseCombo("Page_Down")).toEqual({ modifiers: [], key: "pagedown" });
    expect(parseCombo("Return")).toEqual({ modifiers: [], key: "enter" });
    expect(parseCombo("ctrl++")).toEqual({ modifiers: ["control"], key: "+" });
    expect(parseCombo("F5")).toEqual({ modifiers: [], key: "f5" });
    expect(parseCombo("")).toBeNull();
    expect(parseCombo("cmd")).toBeNull();
    expect(parseCombo("hello")).toBeNull();
    expect(parseCombo("a+b")).toBeNull();
  });

  it("describes a key for the browser, with text only when the key types something", () => {
    expect(browserKey("Enter")).toEqual({ key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", modifiers: 0, commands: [] });
    expect(browserKey("ArrowDown")).toEqual({ key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40, modifiers: 0, commands: [] });
    expect(browserKey("shift+a")).toMatchObject({ key: "A", code: "KeyA", windowsVirtualKeyCode: 65, text: "A", modifiers: 8 });
    expect(browserKey("Meta+A", "darwin")).toEqual({ key: "a", code: "KeyA", windowsVirtualKeyCode: 65, modifiers: 4, commands: ["selectAll"] });
    expect(browserKey("Control+A", "linux")).toMatchObject({ modifiers: 2, commands: [] });
    expect(browserKey("F12")).toMatchObject({ key: "F12", windowsVirtualKeyCode: 123 });
    expect(browserKey("nonsense")).toBeNull();
  });

  it("maps a key to its Mac key code and flags", () => {
    expect(macKey("cmd+s")).toEqual({ code: 1, flags: 1 << 20 });
    expect(macKey("Return")).toEqual({ code: 36, flags: 0 });
    expect(macKey("ctrl+alt+shift+Down")).toEqual({ code: 125, flags: (1 << 18) | (1 << 19) | (1 << 17) });
    expect(macKey("BackSpace")).toEqual({ code: 51, flags: 0 });
    expect(macKey("F1")).toEqual({ code: 122, flags: 0 });
    expect(macKey("é")).toBeNull();
  });
});

const DISPLAY = { x: 0, y: 0, width: 200, height: 100 };

function win(pid: number, x: number, y: number, width: number, height: number, layer = 0, owner = `app${pid}`): ScreenWindow {
  return { pid, owner, bundleId: `com.example.app${pid}`, layer, x, y, width, height };
}

/** Front to back: a share tool's overlay, the menu bar, the Dock's see-through window, then app 2 over app 1. */
function scene(extra: ScreenWindow[] = []): Scene {
  return {
    displays: [DISPLAY],
    apps: new Set([1, 2]),
    windows: [
      win(90, 0, 0, 200, 100, 2147483631, "ShareTool"),
      win(91, 0, 0, 200, 6, 24, "Window Server"),
      win(92, 0, 0, 200, 100, 20, "Dock"),
      ...extra,
      win(2, 100, 20, 80, 60),
      win(1, 20, 20, 120, 60),
    ],
  };
}

describe("windows on screen", () => {
  it("finds the window a click would land in, looking through full-screen system overlays", () => {
    expect(windowAt(scene(), 30, 30)?.pid).toBe(1);
    expect(windowAt(scene(), 120, 30)?.pid).toBe(2);
    expect(windowAt(scene(), 50, 3)?.owner).toBe("Window Server");
    expect(windowAt(scene(), 10, 90)).toBeNull();
    const banner = win(93, 20, 20, 30, 10, 23, "Notification Center");
    expect(windowAt(scene([banner]), 30, 25)?.owner).toBe("Notification Center");
  });

  it("greys out everything but the app's own windows and the menu bar", () => {
    const pixels = Buffer.alloc(200 * 100 * 4, 0x10);
    const shown = maskOtherApps(pixels, 200, 100, DISPLAY, 1, scene(), 1);
    const at = (x: number, y: number) => pixels[(y * 200 + x) * 4];
    expect(shown).toBe(true);
    expect(at(30, 30)).toBe(0x10);
    expect(at(120, 30)).toBe(0x8a);
    expect(at(150, 30)).toBe(0x8a);
    expect(at(10, 90)).toBe(0x8a);
    expect(at(50, 3)).toBe(0x10);
  });

  it("scales a screenshot of half the size the same way, and reports an app with nothing on screen", () => {
    const pixels = Buffer.alloc(100 * 50 * 4, 0x10);
    expect(maskOtherApps(pixels, 100, 50, DISPLAY, 0.5, scene(), 2)).toBe(true);
    expect(pixels[(15 * 100 + 60) * 4]).toBe(0x10);
    expect(pixels[(15 * 100 + 20) * 4]).toBe(0x8a);
    expect(maskOtherApps(Buffer.alloc(100 * 50 * 4), 100, 50, DISPLAY, 0.5, scene(), 7)).toBe(false);
  });

  it("keeps screenshots within what the model sees at full size", () => {
    expect(screenshotScale(1280, 800)).toBe(1);
    const scale = screenshotScale(2560, 1440);
    expect(2560 * scale).toBeLessThanOrEqual(1568);
    expect(2560 * scale * 1440 * scale).toBeLessThanOrEqual(1_150_001);
  });
});

class FakeDriver implements ComputerDriver {
  readonly selfPid = 99;
  allowed = { screen: true, accessibility: true };
  frontPid: number | null = 2;
  readonly sent: { pid: number; steps: InputStep[] }[] = [];
  readonly opened: unknown[] = [];
  clipboard = "what the user copied";
  pastes: string[] = [];
  stopNext = false;
  readonly apps = [
    { pid: 1, name: "备忘录", fileName: "Notes", bundleId: "com.apple.Notes", hidden: false },
    { pid: 2, name: "Safari", fileName: "Safari", bundleId: "com.apple.Safari", hidden: false },
    { pid: 99, name: "NeoBot", fileName: "NeoBot", bundleId: "com.neobot.desktop", hidden: false },
  ];

  permissions = () => this.allowed;
  async state(): Promise<DesktopState> {
    // The frontmost app's window is on top.
    const windows = [win(2, 100, 20, 80, 60), win(1, 20, 20, 120, 60)];
    if (this.frontPid === 1) windows.reverse();
    return { frontPid: this.frontPid, apps: this.apps, windows: [win(91, 0, 0, 200, 6, 24, "Window Server"), ...windows] };
  }
  async input(pid: number, steps: InputStep[]) {
    this.sent.push({ pid, steps });
    if (steps.some((s) => s.t === "key" && s.code === 9)) this.pastes.push(this.clipboard);
    const stopped = this.stopNext;
    this.stopNext = false;
    return { stopped };
  }
  async open(app: { bundleId: string } | { name: string }) {
    this.opened.push(app);
    if ("bundleId" in app) this.frontPid = this.apps.find((a) => a.bundleId === app.bundleId)?.pid ?? this.frontPid;
    else throw new Error("Unable to find application");
  }
  displays = () => [{ id: "1", ...DISPLAY }];
  async capture(_display: unknown, width: number, height: number): Promise<Capture | null> {
    return { pixels: Buffer.alloc(width * height * 4, 0x10), width, height };
  }
  encode = (capture: Capture) => `${capture.width}x${capture.height}`;
  async replaceClipboard(text: string) {
    const before = this.clipboard;
    this.clipboard = text;
    return async () => {
      this.clipboard = before;
    };
  }
}

const act = (control: MacComputerControl, action: Partial<ComputerAction> & Pick<ComputerAction, "app" | "action">) =>
  control.act("s1", action as ComputerAction);

describe("MacComputerControl", () => {
  it("lists open apps by their English and local names, without NeoBot itself", async () => {
    const control = new MacComputerControl(new FakeDriver());
    expect(await control.apps()).toBe("Safari — frontmost\nNotes (备忘录)");
  });

  it("brings the named app to the front and returns a screenshot of it", async () => {
    const driver = new FakeDriver();
    const control = new MacComputerControl(driver);
    const shot = await act(control, { app: "Notes", action: "screenshot" });
    expect(driver.opened).toEqual([{ bundleId: "com.apple.Notes" }]);
    expect(shot.text).toBe("Screenshot, 200×100: 备忘录 and the menu bar; everything else is greyed out.");
    expect(shot.images).toEqual([{ mediaType: "image/jpeg", data: "200x100" }]);
    expect(driver.sent).toEqual([]);
  });

  it("clicks only at points inside the app's own windows", async () => {
    const driver = new FakeDriver();
    const control = new MacComputerControl(driver);
    await expect(act(control, { app: "Notes", action: "left_click", coordinate: [30, 30] })).rejects.toThrow(/take a screenshot of 备忘录/);
    await act(control, { app: "Notes", action: "screenshot" });

    await act(control, { app: "notes", action: "double_click", coordinate: [30, 30] });
    expect(driver.sent.at(-1)).toEqual({
      pid: 1,
      steps: [
        { t: "move", x: 30, y: 30 },
        { t: "sleep", ms: 40 },
        { t: "down", x: 30, y: 30, button: "left", count: 1 },
        { t: "up", x: 30, y: 30, button: "left", count: 1 },
        { t: "down", x: 30, y: 30, button: "left", count: 2 },
        { t: "up", x: 30, y: 30, button: "left", count: 2 },
      ],
    });

    const before = driver.sent.length;
    await expect(act(control, { app: "Notes", action: "left_click", coordinate: [160, 30] })).rejects.toThrow(/not in 备忘录.*over app2/);
    await expect(act(control, { app: "Notes", action: "left_click", coordinate: [10, 90] })).rejects.toThrow(/over the desktop/);
    await expect(act(control, { app: "Notes", action: "left_click", coordinate: [500, 30] })).rejects.toThrow(/outside the screenshot/);
    await expect(
      act(control, { app: "Notes", action: "left_click_drag", start_coordinate: [30, 30], coordinate: [160, 30] }),
    ).rejects.toThrow(/not in 备忘录/);
    expect(driver.sent).toHaveLength(before);

    await act(control, { app: "Notes", action: "left_click", coordinate: [50, 3] });
    expect(driver.sent.at(-1)?.steps[0]).toEqual({ t: "move", x: 50, y: 3 });
  });

  it("will not reuse coordinates from another app's screenshot", async () => {
    const driver = new FakeDriver();
    const control = new MacComputerControl(driver);
    await act(control, { app: "Safari", action: "screenshot" });
    await expect(act(control, { app: "Notes", action: "left_click", coordinate: [30, 30] })).rejects.toThrow(/take a screenshot of 备忘录/);
  });

  it("types by pasting, puts the clipboard back, and sends keys but not system shortcuts", async () => {
    const driver = new FakeDriver();
    const control = new MacComputerControl(driver);
    await act(control, { app: "Safari", action: "type", text: "你好 world" });
    expect(driver.sent.at(-1)).toEqual({ pid: 2, steps: [{ t: "key", code: 9, flags: 1 << 20 }] });
    expect(driver.pastes).toEqual(["你好 world"]);
    expect(driver.clipboard).toBe("what the user copied");

    await act(control, { app: "Safari", action: "key", text: "cmd+l" });
    expect(driver.sent.at(-1)?.steps).toEqual([{ t: "key", code: 37, flags: 1 << 20 }]);
    const before = driver.sent.length;
    for (const combo of ["cmd+Tab", "cmd+space", "cmd+shift+q", "ctrl+cmd+q", "cmd+alt+Escape", "ctrl+Left"]) {
      await expect(act(control, { app: "Safari", action: "key", text: combo })).rejects.toThrow(/system shortcut/);
    }
    await expect(act(control, { app: "Safari", action: "key", text: "wiggle" })).rejects.toThrow(/not a key/);
    expect(driver.sent).toHaveLength(before);
  });

  it("scrolls at a point and says when another app took over", async () => {
    const driver = new FakeDriver();
    const control = new MacComputerControl(driver);
    await act(control, { app: "Safari", action: "screenshot" });
    driver.stopNext = true;
    const result = await act(control, { app: "Safari", action: "scroll", coordinate: [150, 50], scroll_direction: "down", scroll_amount: 3 });
    expect(driver.sent.at(-1)?.steps).toEqual([{ t: "move", x: 150, y: 50 }, { t: "sleep", ms: 40 }, { t: "scroll", dx: 0, dy: -3 }]);
    expect(result.text).toMatch(/^Another app came to the front/);
  });

  it("refuses its own window, apps that are not open, and work without the system's permission", async () => {
    const driver = new FakeDriver();
    const control = new MacComputerControl(driver);
    await expect(act(control, { app: "NeoBot", action: "screenshot" })).rejects.toThrow(/its own window/);
    await expect(act(control, { app: "Mail", action: "screenshot" })).rejects.toThrow(/Mail is not open\. Open apps: Notes \(备忘录\), Safari\./);
    await expect(act(control, { app: "Nonexistent", action: "open" })).rejects.toThrow(/no app named Nonexistent/);

    driver.allowed = { screen: true, accessibility: false };
    await expect(act(control, { app: "Safari", action: "key", text: "Return" })).rejects.toThrow(/Accessibility/);
    expect((await act(control, { app: "Safari", action: "screenshot" })).images).toHaveLength(1);
    driver.allowed = { screen: false, accessibility: true };
    await expect(act(control, { app: "Safari", action: "screenshot" })).rejects.toThrow(/record the screen/);
    expect(driver.sent).toEqual([]);
  });
});

describe.runIf(process.platform === "darwin")("mac-agent.js", () => {
  const script = path.resolve(import.meta.dirname, "../src/main/control/mac-agent.js");
  const run = (command: object) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      execFile("/usr/bin/osascript", ["-l", "JavaScript", script, JSON.stringify(command)], { encoding: "utf8" }, (error, stdout) =>
        error ? reject(error) : resolve(JSON.parse(stdout) as Record<string, unknown>),
      );
    });

  it("reports the apps and windows on screen", async () => {
    const state = (await run({ op: "state" })) as unknown as DesktopState & { ok: boolean };
    expect(state.ok).toBe(true);
    expect(state.apps.length).toBeGreaterThan(0);
    expect(state.apps[0]).toEqual({ pid: expect.any(Number), name: expect.any(String), fileName: expect.any(String), bundleId: expect.any(String), hidden: expect.any(Boolean) });
    expect(state.windows.every((w) => Number.isFinite(w.x) && Number.isFinite(w.width) && typeof w.owner === "string")).toBe(true);
  });

  // A dry run builds every event and posts none, so nothing moves on the machine running the tests.
  it("builds every kind of input event", async () => {
    const steps: InputStep[] = [
      { t: "move", x: 10, y: 10 },
      { t: "down", x: 10, y: 10, button: "left", count: 2 },
      { t: "up", x: 10, y: 10, button: "left", count: 2 },
      { t: "down", x: 10, y: 10, button: "right", count: 1 },
      { t: "up", x: 10, y: 10, button: "middle", count: 1 },
      { t: "drag", x: 12, y: 12, button: "left" },
      { t: "scroll", dx: 0, dy: -3 },
      { t: "key", code: 9, flags: 1 << 20 },
      { t: "sleep", ms: 10 },
    ];
    expect(await run({ op: "input", pid: 1, dryRun: true, steps })).toEqual({ ok: true });
    expect(await run({ op: "input", pid: 1, dryRun: true, steps: [{ t: "wiggle" }] })).toEqual({ ok: false, error: "unknown step wiggle" });
  });

  it("posts nothing unless the app is frontmost", async () => {
    expect(await run({ op: "input", pid: 1, steps: [{ t: "move", x: 10, y: 10 }] })).toEqual({ ok: true, stopped: "not_frontmost" });
  });
});
