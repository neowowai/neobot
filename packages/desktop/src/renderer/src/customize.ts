/** Splits a command line into words the way a POSIX shell treats quotes and backslashes, without expanding anything. */
export function splitCommandLine(line: string): string[] {
  const words: string[] = [];
  let current = "";
  let started = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < line.length) current += line[++i];
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (ch === "\\" && i + 1 < line.length) {
      current += line[++i];
      started = true;
    } else if (/\s/.test(ch)) {
      if (started) words.push(current);
      current = "";
      started = false;
    } else {
      current += ch;
      started = true;
    }
  }
  if (started) words.push(current);
  return words;
}

/** The inverse of {@link splitCommandLine}: quotes only the words that need it. */
export function joinCommandLine(words: readonly string[]): string {
  return words.map((w) => (/^[\w@%+=:,./~-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)).join(" ");
}

/** An environment variable or header in the connector form. `saved` means the host has a value for `key`. */
export interface SecretRow {
  key: string;
  value: string;
  saved: boolean;
}

/** What the host expects: a blank value on a saved row keeps the saved value, and rows without a name are dropped. */
export function rowsToRecord(rows: readonly SecretRow[]): Record<string, string | null> {
  const record: Record<string, string | null> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (key === "") continue;
    record[key] = row.value === "" && row.saved ? null : row.value;
  }
  return record;
}
