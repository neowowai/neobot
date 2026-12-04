/** "Hello world" for "hello world": the first letter of the text in upper case, the rest as it is. */
export function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The text cut to `max` characters, ending in "…" when anything was cut. The result is never longer than `max`. */
export function truncate(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}
