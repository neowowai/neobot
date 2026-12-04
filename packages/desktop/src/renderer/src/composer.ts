import { type AttachmentInput, IMAGE_MEDIA_TYPES, type ImageMediaType, type MentionInput, type MessageAttachment, type MessageExtras } from "@neobot/protocol";

/** An attachment waiting in the box. */
export interface Draft {
  id: string;
  /** What goes to the host. */
  input: AttachmentInput;
  /** How it looks in the box and, once sent, with the message. */
  shown: MessageAttachment;
}

/** Something picked from the @ menu. `token` is how it reads as text, such as `@src/app.ts`. */
export interface Mention {
  token: string;
  input: MentionInput;
  shown: MessageAttachment;
}

export const MAX_ATTACHMENTS = 10;

/**
 * The @ token being typed at the caret, with no space between the @ and the caret. An @ that
 * follows a letter or digit is part of an e-mail address or a handle, not a mention; Chinese
 * and Japanese are written without spaces, so any other character may come before it.
 */
export function mentionQueryAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("@");
  if (start === -1) return null;
  const query = before.slice(start + 1);
  if (/\s/.test(query)) return null;
  const previous = before[start - 1];
  if (previous !== undefined && /[A-Za-z0-9._%+-]/.test(previous)) return null;
  return { start, query };
}

export function toExtras(drafts: readonly Draft[], mentions: readonly Mention[]): { extras: MessageExtras; shown: MessageAttachment[] } {
  return {
    extras: { attachments: drafts.map((d) => d.input), mentions: mentions.map((m) => m.input) },
    shown: [...drafts.map((d) => d.shown), ...mentions.map((m) => m.shown)],
  };
}

/** Larger pictures are scaled down to this before they are sent; models see no more detail beyond it. */
export const MAX_IMAGE_EDGE = 1568;
/** A picture file is sent as it is when it is no bigger than this; otherwise it is re-encoded. */
export const MAX_ORIGINAL_IMAGE_BYTES = 3_500_000;

/** How a picture of the given size goes to the model: untouched, or scaled to fit. */
export function imagePlan(type: string, bytes: number, width: number, height: number): { keep: true } | { keep: false; width: number; height: number } {
  const sendable = (IMAGE_MEDIA_TYPES as readonly string[]).includes(type);
  const edge = Math.max(width, height);
  if (sendable && bytes <= MAX_ORIGINAL_IMAGE_BYTES && edge <= MAX_IMAGE_EDGE) return { keep: true };
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(edge, 1));
  return { keep: false, width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function isSendableImage(type: string): type is ImageMediaType {
  return (IMAGE_MEDIA_TYPES as readonly string[]).includes(type);
}

/** How an attachment is written when it is mentioned in the text. */
export function mentionToken(item: MessageAttachment): string {
  return `@${item.kind === "skill" || item.kind === "connector" || item.kind === "plugin" ? item.name : (item.path ?? item.name)}`;
}

/**
 * Cuts a sent message's text at the mentions it carries, so they can be drawn as chips. A
 * longer token wins over one it starts with, as `@src/app.tsx` over `@src/app.ts`, and, as
 * when typing, an @ after a letter or digit is part of an address, not a mention.
 */
export function splitMentions(text: string, items: readonly MessageAttachment[]): (string | MessageAttachment)[] {
  const byToken = new Map(items.map((item) => [mentionToken(item), item] as const));
  const tokens = [...byToken.keys()].sort((a, b) => b.length - a.length);
  const parts: (string | MessageAttachment)[] = [];
  let plain = "";
  for (let at = 0; at < text.length; ) {
    const starts = text[at] === "@" && !/[A-Za-z0-9._%+-]/.test(text[at - 1] ?? "");
    const token = starts ? tokens.find((candidate) => text.startsWith(candidate, at)) : undefined;
    const item = token ? byToken.get(token) : undefined;
    if (!token || !item) {
      plain += text[at];
      at++;
      continue;
    }
    if (plain !== "") parts.push(plain);
    plain = "";
    parts.push(item);
    at += token.length;
  }
  if (plain !== "") parts.push(plain);
  return parts;
}

/** A token count as people read it: 950, 84K, 1.2M. */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(count % 1_000_000 === 0 ? 0 : 1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}K`;
  return String(Math.max(0, Math.round(count)));
}

/** Dollars as people read a bill: 0.004, 0.42, 12.30, each after a dollar sign. */
export function formatCost(usd: number): string {
  return "$" + usd.toFixed(usd > 0 && usd < 0.01 ? 3 : 2);
}
