// JavaScript for Automation, run with `osascript -l JavaScript`: the only way to reach
// CoreGraphics and AppKit from here without a compiled helper. It is given one JSON command
// and prints one JSON answer. Points are global display points, origin at the main display's
// top left, which is what CGEvent and CGWindowList use.
ObjC.import("CoreGraphics");
ObjC.import("AppKit");
ObjC.import("ApplicationServices");

function appInfo(app) {
  const url = app.bundleURL;
  const file = url.isNil() ? "" : ObjC.unwrap(url.lastPathComponent);
  return {
    pid: Number(app.processIdentifier),
    name: ObjC.unwrap(app.localizedName) || "",
    // The app's name in English, whatever language the system is in.
    fileName: file.replace(/\.app$/, ""),
    bundleId: app.bundleIdentifier.isNil() ? "" : ObjC.unwrap(app.bundleIdentifier),
    hidden: Boolean(app.hidden),
  };
}

function state() {
  const workspace = $.NSWorkspace.sharedWorkspace;
  // NSApplicationActivationPolicyRegular (0): apps with a Dock icon and windows.
  const apps = ObjC.unwrap(workspace.runningApplications).filter((a) => Number(a.activationPolicy) === 0).map(appInfo);
  const front = workspace.frontmostApplication;
  // kCGWindowListOptionOnScreenOnly (1): front to back.
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) || [];
  const bundleIds = {};
  const bundleIdOf = (pid) => {
    if (!(pid in bundleIds)) {
      const owner = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
      bundleIds[pid] = owner.isNil() || owner.bundleIdentifier.isNil() ? "" : ObjC.unwrap(owner.bundleIdentifier);
    }
    return bundleIds[pid];
  };
  const windows = list.map((w) => ({
    pid: w.kCGWindowOwnerPID,
    owner: w.kCGWindowOwnerName || "",
    bundleId: bundleIdOf(w.kCGWindowOwnerPID),
    layer: w.kCGWindowLayer,
    x: w.kCGWindowBounds.X,
    y: w.kCGWindowBounds.Y,
    width: w.kCGWindowBounds.Width,
    height: w.kCGWindowBounds.Height,
  }));
  return { trusted: Boolean($.AXIsProcessTrusted()), frontPid: front.isNil() ? null : Number(front.processIdentifier), apps, windows };
}

// CGEventType and CGMouseButton values (CGEventTypes.h).
const MOUSE = {
  left: { down: 1, up: 2, drag: 6, button: 0 },
  right: { down: 3, up: 4, drag: 7, button: 1 },
  middle: { down: 25, up: 26, drag: 27, button: 2 },
};
const MOUSE_MOVED = 5;
const CLICK_STATE_FIELD = 1; // kCGMouseEventClickState
const HID_TAP = 0; // kCGHIDEventTap
const SCROLL_UNIT_LINE = 1; // kCGScrollEventUnitLine

function input(command) {
  const post = (event) => {
    if (!command.dryRun) $.CGEventPost(HID_TAP, event);
  };
  const mouse = (type, step, button) => {
    const event = $.CGEventCreateMouseEvent(null, type, { x: step.x, y: step.y }, button);
    if (step.count) $.CGEventSetIntegerValueField(event, CLICK_STATE_FIELD, step.count);
    if (step.flags) $.CGEventSetFlags(event, step.flags);
    post(event);
  };
  for (const step of command.steps) {
    // Checked before every step: another app coming to the front must not receive the rest.
    const front = $.NSWorkspace.sharedWorkspace.frontmostApplication;
    if (!command.dryRun && (front.isNil() || Number(front.processIdentifier) !== command.pid)) return { stopped: "not_frontmost" };
    const buttons = MOUSE[step.button || "left"];
    switch (step.t) {
      case "move":
        mouse(MOUSE_MOVED, step, 0);
        break;
      case "down":
        mouse(buttons.down, step, buttons.button);
        break;
      case "up":
        mouse(buttons.up, step, buttons.button);
        break;
      case "drag":
        mouse(buttons.drag, step, buttons.button);
        break;
      case "scroll":
        post($.CGEventCreateScrollWheelEvent2(null, SCROLL_UNIT_LINE, 2, step.dy, step.dx, 0));
        break;
      case "key": {
        for (const down of [true, false]) {
          const event = $.CGEventCreateKeyboardEvent(null, step.code, down);
          $.CGEventSetFlags(event, step.flags);
          post(event);
        }
        break;
      }
      case "sleep":
        delay(step.ms / 1000);
        break;
      default:
        throw new Error("unknown step " + step.t);
    }
  }
  return {};
}

function run(argv) {
  try {
    const command = JSON.parse(argv[0]);
    const result = command.op === "state" ? state() : command.op === "input" ? input(command) : null;
    if (result === null) throw new Error("unknown op " + command.op);
    return JSON.stringify(Object.assign({ ok: true }, result));
  } catch (err) {
    return JSON.stringify({ ok: false, error: String((err && err.message) || err) });
  }
}
