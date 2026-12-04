import type { MessageAttachment } from "@neobot/protocol";
import { type Mention, mentionQueryAt } from "./composer";

/**
 * The message box is a contenteditable element whose DOM is the text: text nodes, <br> for a
 * line break, and one element per mention that cannot be edited inside, so the browser treats
 * it as a single character for the caret, selection and deletion. These read and change it.
 */

const escapeHTML = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The text the box holds, with each mention as its token, such as `@src/app.ts`. */
export function textOf(root: Node): string {
  let out = "";
  root.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      out += child.nodeValue ?? "";
    } else if (child instanceof HTMLElement) {
      if (child.dataset.token !== undefined) out += child.dataset.token;
      else if (child.tagName === "BR") out += "\n";
      else {
        // Chromium wraps a pasted line in a <div>.
        if (out !== "" && !out.endsWith("\n")) out += "\n";
        out += textOf(child);
      }
    }
  });
  // Chromium writes a no-break space where an ordinary one would collapse.
  return out.replace(/\u00a0/g, " ");
}

/**
 * What the user wrote in the box. Chromium ends an editable element with a <br> that is not a
 * line of the text (a real line break at the end shows up as two), so one is dropped.
 */
export function boxText(root: HTMLElement): string {
  return textOf(root).replace(/\n$/, "");
}

/** The mentions in the box, each once, in order. */
export function mentionsIn(root: HTMLElement): Mention[] {
  const found = new Map<string, Mention>();
  for (const chip of root.querySelectorAll<HTMLElement>("[data-token]")) {
    try {
      const mention = JSON.parse(chip.dataset.mention ?? "") as Mention;
      if (!found.has(mention.token)) found.set(mention.token, mention);
    } catch {
      // Not a chip this module made.
    }
  }
  return [...found.values()];
}

/** The @ token being typed at the caret, and where it is. */
export interface Typing {
  node: Text;
  start: number;
  end: number;
  query: string;
}

export function typingAt(root: HTMLElement): Typing | null {
  const selection = document.getSelection();
  if (!selection || !selection.isCollapsed) return null;
  const node = selection.anchorNode;
  if (!(node instanceof Text) || !root.contains(node)) return null;
  const before = node.data.slice(0, selection.anchorOffset);
  const found = mentionQueryAt(before, before.length);
  return found ? { node, start: found.start, end: selection.anchorOffset, query: found.query } : null;
}

export function chipLabel(shown: MessageAttachment): string {
  return shown.name;
}

function chipHTML(mention: Mention, icon: string): string {
  const data = escapeHTML(JSON.stringify(mention));
  const title = escapeHTML(mention.shown.path ?? mention.shown.name);
  return (
    `<span class="mention ${mention.shown.kind}" contenteditable="false" data-token="${escapeHTML(mention.token)}" data-mention="${data}" title="${title}">` +
    `${icon}<span class="mention-name">${escapeHTML(chipLabel(mention.shown))}</span></span>`
  );
}

/**
 * Replaces the token being typed with a chip and a space. It goes through execCommand, which
 * is the only way to change an editable element and keep the browser's undo history in step.
 */
export function insertChip(root: HTMLElement, typing: Typing, mention: Mention, icon: string): void {
  const selection = document.getSelection();
  if (!selection || !root.contains(typing.node)) return;
  const range = document.createRange();
  range.setStart(typing.node, Math.min(typing.start, typing.node.length));
  range.setEnd(typing.node, Math.min(typing.end, typing.node.length));
  selection.removeAllRanges();
  selection.addRange(range);
  root.focus();
  document.execCommand("insertHTML", false, `${chipHTML(mention, icon)}&nbsp;`);
}

export function insertText(root: HTMLElement, text: string): void {
  root.focus();
  document.execCommand("insertText", false, text);
}

/** Puts plain text in the box in place of what it holds, with the caret after it. */
export function replaceText(root: HTMLElement, text: string): void {
  root.replaceChildren(document.createTextNode(text));
  root.focus();
  const selection = document.getSelection();
  selection?.selectAllChildren(root);
  selection?.collapseToEnd();
}

/** What is selected, as text with mention tokens, for the clipboard. */
export function selectedText(root: HTMLElement): string | null {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  const text = textOf(range.cloneContents());
  // A selection that runs to the end takes in the <br> Chromium keeps there.
  const rest = document.createRange();
  rest.selectNodeContents(root);
  rest.setStart(range.endContainer, range.endOffset);
  return textOf(rest.cloneContents()) === "" ? text.replace(/\n$/, "") : text;
}

/** The character before the caret, across node boundaries; a chip counts as a letter. */
export function needsSpaceBeforeCaret(root: HTMLElement): boolean {
  const selection = document.getSelection();
  if (!selection || selection.rangeCount === 0 || !root.contains(selection.anchorNode)) return boxText(root).trim() !== "";
  const range = selection.getRangeAt(0).cloneRange();
  range.collapse(true);
  range.setStart(root, 0);
  const before = textOf(range.cloneContents());
  return before !== "" && !/\s$/.test(before);
}
