// Runs inside the page the built-in browser shows, in an isolated world: it shares the page's
// DOM but none of its JavaScript, so the page cannot change what this reports. The main process
// calls it with one command and gets JSON-safe data back. Everything it returns is page content
// and must be treated as untrusted.
(command) => {
  const state = (globalThis.__neobotAgent ||= { next: 1, refs: new WeakMap(), elements: new Map() });

  const SKIPPED = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "TITLE", "BASE", "PARAM", "SOURCE", "TRACK"]);
  const INTERACTIVE = new Set([
    "link", "button", "checkbox", "radio", "slider", "textbox", "searchbox", "combobox", "listbox", "tab", "menuitem",
    "menuitemcheckbox", "menuitemradio", "option", "switch", "spinbutton", "treeitem", "file", "clickable",
  ]);
  const CONTAINERS = new Set(["navigation", "main", "form", "dialog", "alertdialog", "alert", "list", "listitem", "table", "row", "menu", "tablist", "toolbar", "region", "iframe"]);
  const BUTTON_INPUTS = new Set(["button", "submit", "reset", "image"]);
  const TAG_ROLES = {
    BUTTON: "button", SUMMARY: "button", TEXTAREA: "textbox", SELECT: "combobox", IMG: "image", NAV: "navigation",
    MAIN: "main", FORM: "form", DIALOG: "dialog", UL: "list", OL: "list", LI: "listitem", TABLE: "table", TR: "row",
    H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading", IFRAME: "iframe",
  };

  const squash = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
  const clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);

  function roleOf(el, style) {
    const explicit = squash(el.getAttribute("role")).split(" ")[0];
    if (explicit && explicit !== "presentation" && explicit !== "none" && explicit !== "generic") return explicit;
    const tag = el.tagName;
    if (tag === "A") return el.hasAttribute("href") ? "link" : null;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (type === "hidden") return "hidden";
      if (BUTTON_INPUTS.has(type)) return "button";
      if (type === "checkbox" || type === "radio" || type === "file") return type;
      if (type === "range") return "slider";
      return "textbox";
    }
    if (TAG_ROLES[tag]) return TAG_ROLES[tag];
    if (el.isContentEditable && !(el.parentElement && el.parentElement.isContentEditable)) return "textbox";
    if (el.hasAttribute("onclick") || (el.tabIndex >= 0 && el.hasAttribute("tabindex"))) return "clickable";
    // Pages built from <div>s mark what can be clicked only with the pointer cursor.
    if (style.cursor === "pointer" && !(el.parentElement && getComputedStyle(el.parentElement).cursor === "pointer")) return "clickable";
    return null;
  }

  function labelText(el) {
    const ids = squash(el.getAttribute("aria-labelledby"));
    if (ids) {
      const root = el.getRootNode();
      const text = squash(ids.split(" ").map((id) => (root.getElementById ? root.getElementById(id) : null)?.textContent ?? "").join(" "));
      if (text) return text;
    }
    const aria = squash(el.getAttribute("aria-label"));
    if (aria) return aria;
    if (el.labels && el.labels.length > 0) return squash([...el.labels].map(captionOf).join(" "));
    return "";
  }

  /** A label's words without those of the fields it wraps, such as a dropdown's options. */
  function captionOf(label) {
    let text = "";
    const collect = (node) => {
      if (node.nodeType === 3) text += node.nodeValue;
      else if (node.nodeType === 1 && !/^(INPUT|SELECT|TEXTAREA|BUTTON)$/.test(node.tagName)) node.childNodes.forEach(collect);
    };
    collect(label);
    return text;
  }

  function nameOf(el, role) {
    const label = labelText(el);
    if (label) return label;
    const tag = el.tagName;
    if (tag === "IMG" || (tag === "INPUT" && el.type === "image")) return squash(el.getAttribute("alt")) || squash(el.getAttribute("title"));
    if (tag === "INPUT" && BUTTON_INPUTS.has(el.type)) return squash(el.value) || el.type;
    if (role === "textbox" || role === "searchbox" || role === "combobox" || role === "slider" || role === "spinbutton" || role === "file") {
      return squash(el.getAttribute("placeholder")) || squash(el.getAttribute("title")) || squash(el.getAttribute("name"));
    }
    const text = squash(el.innerText ?? el.textContent);
    if (text) return text;
    const image = el.querySelector && el.querySelector("img[alt], svg[aria-label]");
    return squash(el.getAttribute("title")) || squash(image?.getAttribute("alt") ?? image?.getAttribute("aria-label"));
  }

  function refOf(el) {
    let ref = state.refs.get(el);
    if (!ref) {
      ref = "e" + state.next++;
      state.refs.set(el, ref);
    }
    state.elements.set(ref, new WeakRef(el));
    return ref;
  }

  function describe(el, role) {
    let line = "- " + role;
    const name = clip(nameOf(el, role), 120);
    if (name) line += " " + JSON.stringify(name);
    if (INTERACTIVE.has(role)) line += " [ref=" + refOf(el) + "]";
    if (role === "heading") line += " [level=" + (/^H\d$/.test(el.tagName) ? el.tagName.slice(1) : el.getAttribute("aria-level") || "2") + "]";
    if (role === "checkbox" || role === "radio" || role === "switch" || role === "menuitemcheckbox" || role === "menuitemradio") {
      const checked = "checked" in el && el.tagName === "INPUT" ? el.checked : el.getAttribute("aria-checked") === "true";
      if (checked) line += " [checked]";
    }
    if (el.disabled || el.getAttribute("aria-disabled") === "true") line += " [disabled]";
    if (el.getAttribute("aria-expanded")) line += el.getAttribute("aria-expanded") === "true" ? " [expanded]" : " [collapsed]";
    if (el.getAttribute("aria-selected") === "true" || el.getAttribute("aria-current")) line += " [selected]";
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      if (role === "textbox" && type !== "text" && el.tagName === "INPUT") line += " [type=" + type + "]";
      if (role === "textbox" || role === "slider") {
        const value = type === "password" ? (el.value ? "•••" : "") : clip(squash(el.value), 200);
        if (value) line += " value=" + JSON.stringify(value);
      }
    } else if (role === "textbox") {
      const value = clip(squash(el.innerText ?? el.textContent), 200);
      if (value && value !== name) line += " value=" + JSON.stringify(value);
    }
    if (el.tagName === "SELECT") {
      const options = [...el.options];
      const chosen = options.filter((o) => o.selected).map((o) => squash(o.label));
      line += " value=" + JSON.stringify(chosen.join(", "));
      line += " options=" + JSON.stringify(options.slice(0, 40).map((o) => squash(o.label))) + (options.length > 40 ? " (+" + (options.length - 40) + " more)" : "");
    }
    if (role === "link") {
      let href = el.getAttribute("href") || "";
      try {
        const url = new URL(href, el.baseURI);
        href = url.origin === location.origin ? url.pathname + url.search + url.hash : url.href;
      } catch {}
      if (href && !href.startsWith("javascript:")) line += " → " + clip(href, 160);
    }
    return line;
  }

  function snapshot(maxChars) {
    state.elements = new Map();
    const lines = [];
    let buffer = "";
    const pad = (depth) => "  ".repeat(Math.min(depth, 12));
    const flush = (depth) => {
      const text = squash(buffer);
      buffer = "";
      if (text) lines.push(pad(depth) + "- text: " + clip(text, 600));
    };
    const childrenOf = (el) => {
      if (el.shadowRoot) return el.shadowRoot.childNodes;
      if (el.tagName === "SLOT") {
        const assigned = el.assignedNodes({ flatten: true });
        return assigned.length > 0 ? assigned : el.childNodes;
      }
      if (el.tagName === "IFRAME") {
        try {
          return el.contentDocument?.body ? [el.contentDocument.body] : [];
        } catch {
          return [];
        }
      }
      return el.childNodes;
    };
    const walk = (node, depth) => {
      if (node.nodeType === 3) {
        buffer += node.nodeValue;
        return;
      }
      if (node.nodeType !== 1 || SKIPPED.has(node.tagName) || node.namespaceURI === "http://www.w3.org/2000/svg") return;
      const el = node;
      const style = el.ownerDocument.defaultView.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse") return;
      if (el.getAttribute("aria-hidden") === "true" || el.inert) return;
      const role = roleOf(el, style);
      if (role === "hidden") return;
      // A clickable card that holds links or buttons of its own is outlined, not summed up in one line.
      const nested = role === "clickable" && el.querySelector("a[href],button,input,select,textarea,[role=button],[role=link]") !== null;
      if (role && !nested && (INTERACTIVE.has(role) || role === "heading" || role === "image")) {
        if (role === "image" && !nameOf(el, role)) return;
        flush(depth);
        lines.push(pad(depth) + describe(el, role));
        return;
      }
      if (el.tagName === "BR") buffer += " ";
      const inline = style.display.startsWith("inline") || style.display === "contents";
      if (!inline) flush(depth);
      if (role === "row" && !el.querySelector("a[href],button,input,select,textarea,[role],[onclick],[tabindex]")) {
        const cells = [...el.children].map((cell) => squash(cell.innerText ?? cell.textContent));
        if (cells.some(Boolean)) lines.push(pad(depth) + "- row: " + clip(cells.join(" | "), 600));
        return;
      }
      let inner = depth;
      let opened = -1;
      if (nested) {
        opened = lines.length;
        lines.push(pad(depth) + "- clickable [ref=" + refOf(el) + "]:");
        inner = depth + 1;
      } else if (role && CONTAINERS.has(role)) {
        const label = role === "iframe" ? squash(el.getAttribute("title")) || squash(el.getAttribute("src")) : labelText(el);
        opened = lines.length;
        lines.push(pad(depth) + "- " + role + (label ? " " + JSON.stringify(clip(label, 120)) : "") + ":");
        inner = depth + 1;
      }
      for (const child of childrenOf(el)) walk(child, inner);
      if (!inline || opened !== -1) flush(inner);
      if (opened !== -1 && lines.length === opened + 1) {
        if (role === "iframe") lines[opened] = lines[opened].slice(0, -1) + " (its content cannot be read from here)";
        else if (nested) lines[opened] = lines[opened].slice(0, -1);
        else lines.pop();
      }
    };
    if (document.body) walk(document.body, 0);
    flush(0);

    let used = 0;
    let kept = lines.length;
    for (let i = 0; i < lines.length; i++) {
      used += lines[i].length + 1;
      if (used > maxChars) {
        kept = i;
        break;
      }
    }
    const scroller = document.scrollingElement || document.documentElement;
    return {
      url: location.href,
      title: clip(squash(document.title), 200),
      outline: lines.slice(0, kept).join("\n"),
      omitted: lines.length - kept,
      viewport: { width: innerWidth, height: innerHeight },
      scrollY: Math.round(scrollY),
      pageHeight: Math.round(scroller ? scroller.scrollHeight : 0),
    };
  }

  function lookup(ref) {
    const el = state.elements.get(ref)?.deref();
    return el && el.isConnected ? el : null;
  }

  function deepElementFromPoint(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }

  function related(a, b) {
    for (let node = b; node; node = node.parentNode || node.host) if (node === a) return true;
    for (let node = a; node; node = node.parentNode || node.host) if (node === b) return true;
    return false;
  }

  /** The point to click, in the top viewport, after bringing the element into view. */
  function locate(ref) {
    const el = lookup(ref);
    if (!el) return { error: "stale" };
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    let box = [...el.getClientRects()].find((r) => r.width > 0 && r.height > 0) || el.getBoundingClientRect();
    // A checkbox or radio styled through its label is itself often invisible.
    if ((box.width === 0 || box.height === 0) && el.labels && el.labels[0]) box = el.labels[0].getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return { error: "hidden" };
    let x = box.left + box.width / 2;
    let y = box.top + box.height / 2;
    for (let view = el.ownerDocument.defaultView; view && view !== window && view.frameElement; view = view.parent) {
      const frame = view.frameElement.getBoundingClientRect();
      x += frame.left + view.frameElement.clientLeft;
      y += frame.top + view.frameElement.clientTop;
    }
    x = Math.min(Math.max(x, 1), innerWidth - 1);
    y = Math.min(Math.max(y, 1), innerHeight - 1);
    const hit = el.ownerDocument === document ? deepElementFromPoint(x, y) : null;
    const covered = hit && !related(el, hit) && !(el.labels && [...el.labels].some((l) => related(l, hit)));
    return {
      x,
      y,
      tag: el.tagName,
      coveredBy: covered ? clip(squash(hit.tagName.toLowerCase() + " " + (hit.innerText ?? "")), 80) : null,
    };
  }

  function deepActiveElement() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    while (el && el.tagName === "IFRAME") {
      try {
        el = el.contentDocument.activeElement;
      } catch {
        break;
      }
    }
    return el;
  }

  /** Gets a field ready for typed text, or, for a dropdown, picks the option outright. */
  function prepare(ref, clear, text) {
    const el = ref ? lookup(ref) : deepActiveElement();
    if (!el) return { error: ref ? "stale" : "nofocus" };
    if (el.tagName === "SELECT") {
      const options = [...el.options];
      const wanted = squash(text).toLowerCase();
      const option =
        options.find((o) => squash(o.label).toLowerCase() === wanted || o.value.toLowerCase() === wanted) ||
        options.find((o) => wanted !== "" && squash(o.label).toLowerCase().includes(wanted));
      if (!option) return { error: "nooption", options: options.slice(0, 40).map((o) => squash(o.label)) };
      if (el.multiple) option.selected = true;
      else el.value = option.value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { chose: squash(option.label) };
    }
    const type = el.tagName === "INPUT" ? (el.getAttribute("type") || "text").toLowerCase() : "";
    const editable = el.tagName === "TEXTAREA" || el.isContentEditable || (el.tagName === "INPUT" && !["checkbox", "radio", "file", "button", "submit", "reset", "image", "range", "color"].includes(type));
    if (!editable) return { error: "noteditable", tag: el.tagName.toLowerCase() };
    if (el.disabled || el.readOnly) return { error: "readonly" };
    el.focus();
    if (clear) {
      if (typeof el.select === "function") el.select();
      else {
        const range = el.ownerDocument.createRange();
        range.selectNodeContents(el);
        const selection = el.ownerDocument.defaultView.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      }
    } else if (typeof el.setSelectionRange === "function") {
      try {
        el.setSelectionRange(el.value.length, el.value.length);
      } catch {}
    }
    return { ready: true, empty: el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? el.value === "" : squash(el.textContent) === "" };
  }

  function scrollBy(target, dx, dy) {
    let el = null;
    if (target && target.ref) {
      el = lookup(target.ref);
      if (!el) return { error: "stale" };
    } else if (target) {
      el = deepElementFromPoint(target.x, target.y);
    }
    for (let node = el; node && node !== document.body && node !== document.documentElement; node = node.parentElement || node.getRootNode().host) {
      if (node.nodeType !== 1) continue;
      const style = getComputedStyle(node);
      const scrollsY = dy !== 0 && /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
      const scrollsX = dx !== 0 && /(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1;
      if (scrollsY || scrollsX) {
        const before = [node.scrollLeft, node.scrollTop];
        node.scrollBy({ left: dx, top: dy, behavior: "instant" });
        return { moved: node.scrollLeft !== before[0] || node.scrollTop !== before[1] };
      }
    }
    const before = [scrollX, scrollY];
    window.scrollBy({ left: dx, top: dy, behavior: "instant" });
    return { moved: scrollX !== before[0] || scrollY !== before[1] };
  }

  switch (command.op) {
    case "snapshot":
      return snapshot(command.maxChars);
    case "locate":
      return locate(command.ref);
    case "prepare":
      return prepare(command.ref, command.clear, command.text);
    case "scroll":
      return scrollBy(command.target, command.dx, command.dy);
    case "view":
      return { width: innerWidth, height: innerHeight, visible: document.visibilityState === "visible", ratio: devicePixelRatio };
    default:
      return { error: "unknown" };
  }
}
