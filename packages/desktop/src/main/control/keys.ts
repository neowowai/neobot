/** Chrome DevTools Protocol modifier bits (Input.dispatchKeyEvent, protocol 1.3). */
const CDP_MODIFIERS: Record<string, number> = { alt: 1, control: 2, meta: 4, shift: 8 };

const MODIFIER_NAMES: Record<string, "alt" | "control" | "meta" | "shift"> = {
  alt: "alt",
  option: "alt",
  opt: "alt",
  control: "control",
  ctrl: "control",
  meta: "meta",
  cmd: "meta",
  command: "meta",
  super: "meta",
  win: "meta",
  shift: "shift",
};

const KEY_ALIASES: Record<string, string> = {
  return: "enter",
  esc: "escape",
  del: "delete",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
  pgup: "pageup",
  pgdn: "pagedown",
  prior: "pageup",
  next: "pagedown",
  spacebar: "space",
  " ": "space",
  kpenter: "enter",
};

interface NamedKey {
  key: string;
  code: string;
  /** Windows virtual-key code, which is what DOM `keyCode` reports. */
  keyCode: number;
  text?: string;
  /** macOS virtual key code (Carbon Events.h, ANSI layout); undefined when the key has none. */
  mac?: number;
}

const NAMED_KEYS: Record<string, NamedKey> = {
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r", mac: 36 },
  tab: { key: "Tab", code: "Tab", keyCode: 9, mac: 48 },
  escape: { key: "Escape", code: "Escape", keyCode: 27, mac: 53 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8, mac: 51 },
  delete: { key: "Delete", code: "Delete", keyCode: 46, mac: 117 },
  space: { key: " ", code: "Space", keyCode: 32, text: " ", mac: 49 },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38, mac: 126 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40, mac: 125 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37, mac: 123 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39, mac: 124 },
  home: { key: "Home", code: "Home", keyCode: 36, mac: 115 },
  end: { key: "End", code: "End", keyCode: 35, mac: 119 },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33, mac: 116 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34, mac: 121 },
};

const MAC_FUNCTION_KEYS = [122, 120, 99, 118, 96, 97, 98, 100, 101, 109, 103, 111];

const MAC_CHARACTER_KEYS: Record<string, number> = {
  a: 0, s: 1, d: 2, f: 3, h: 4, g: 5, z: 6, x: 7, c: 8, v: 9, b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17,
  "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29,
  "]": 30, o: 31, u: 32, "[": 33, i: 34, p: 35, l: 37, j: 38, "'": 39, k: 40, ";": 41, "\\": 42, ",": 43,
  "/": 44, n: 45, m: 46, ".": 47, "`": 50,
};

/** CGEventFlags masks (CGEventTypes.h). */
const MAC_FLAGS: Record<string, number> = { shift: 1 << 17, control: 1 << 18, alt: 1 << 19, meta: 1 << 20 };

/** Editing commands Chromium runs for a shortcut on macOS, where the app menu would otherwise handle it. */
const EDIT_COMMANDS: Record<string, string> = {
  "meta+a": "selectAll",
  "meta+c": "copy",
  "meta+v": "paste",
  "meta+x": "cut",
  "meta+z": "undo",
  "meta+shift+z": "redo",
};

interface Combo {
  modifiers: ("alt" | "control" | "meta" | "shift")[];
  /** Lower-case name of the key itself: a named key, `f5`, or one character. */
  key: string;
}

/** Splits `cmd+shift+s`, `Control+A` or `Page_Down` into modifiers and a key; null when it is not a key. */
export function parseCombo(input: string): Combo | null {
  const text = input.trim();
  if (text === "") return null;
  const parts = text === "+" ? ["+"] : text.split("+").map((p) => p.trim());
  if (text.endsWith("++")) parts.splice(-2, 2, "+");
  const modifiers: Combo["modifiers"] = [];
  let key: string | null = null;
  for (const part of parts) {
    const lower = part.toLowerCase().replace(/[_-](?=.)/g, "");
    const modifier = MODIFIER_NAMES[lower];
    if (modifier && key === null && part !== parts.at(-1)) {
      if (!modifiers.includes(modifier)) modifiers.push(modifier);
      continue;
    }
    if (key !== null) return null;
    key = part.length === 1 ? part.toLowerCase() : (KEY_ALIASES[lower] ?? lower);
  }
  if (key === null || key === "") return null;
  const known = key in NAMED_KEYS || /^f([1-9]|1[0-2])$/.test(key) || [...key].length === 1;
  return known ? { modifiers, key } : null;
}

export interface BrowserKey {
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  text?: string;
  modifiers: number;
  commands: string[];
}

/** A key combination as Input.dispatchKeyEvent takes it; null when it is not a key. */
export function browserKey(input: string, platform: NodeJS.Platform = process.platform): BrowserKey | null {
  const combo = parseCombo(input);
  if (!combo) return null;
  const modifiers = combo.modifiers.reduce((bits, m) => bits | (CDP_MODIFIERS[m] ?? 0), 0);
  const typing = !combo.modifiers.some((m) => m !== "shift");
  const order = (["meta", "control", "alt", "shift"] as const).filter((m) => combo.modifiers.includes(m));
  const command = platform === "darwin" ? EDIT_COMMANDS[[...order, combo.key].join("+")] : undefined;
  const commands = command ? [command] : [];

  const named = NAMED_KEYS[combo.key];
  if (named) {
    const { mac: _mac, text, ...rest } = named;
    return { key: rest.key, code: rest.code, windowsVirtualKeyCode: rest.keyCode, ...(typing && text ? { text } : {}), modifiers, commands };
  }
  const fn = /^f(\d+)$/.exec(combo.key);
  if (fn) return { key: combo.key.toUpperCase(), code: combo.key.toUpperCase(), windowsVirtualKeyCode: 111 + Number(fn[1]), modifiers, commands };

  const shifted = combo.modifiers.includes("shift");
  const char = shifted ? combo.key.toUpperCase() : combo.key;
  const code = /^[a-z]$/.test(combo.key) ? `Key${combo.key.toUpperCase()}` : /^\d$/.test(combo.key) ? `Digit${combo.key}` : "";
  const keyCode = code === "" ? 0 : combo.key.toUpperCase().charCodeAt(0);
  return { key: char, code, windowsVirtualKeyCode: keyCode, ...(typing ? { text: char } : {}), modifiers, commands };
}

export interface MacKey {
  code: number;
  flags: number;
}

/** A key combination as a macOS virtual key code and event flags; null when the ANSI layout has no such key. */
export function macKey(input: string): MacKey | null {
  const combo = parseCombo(input);
  if (!combo) return null;
  const fn = /^f(\d+)$/.exec(combo.key);
  const code = NAMED_KEYS[combo.key]?.mac ?? (fn ? MAC_FUNCTION_KEYS[Number(fn[1]) - 1] : MAC_CHARACTER_KEYS[combo.key]);
  if (code === undefined) return null;
  return { code, flags: combo.modifiers.reduce((bits, m) => bits | (MAC_FLAGS[m] ?? 0), 0) };
}
