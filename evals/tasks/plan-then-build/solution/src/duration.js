const UNITS = [
  ["d", 86_400_000],
  ["h", 3_600_000],
  ["m", 60_000],
  ["s", 1_000],
];

/** Milliseconds as text such as "1h 30m": whole units, largest first, zero parts left out. */
export function formatDuration(ms) {
  if (!Number.isInteger(ms) || ms < 0) throw new RangeError(`not a duration: ${ms}`);
  let rest = Math.floor(ms / 1000) * 1000;
  const parts = [];
  for (const [unit, size] of UNITS) {
    const count = Math.floor(rest / size);
    if (count > 0) parts.push(`${count}${unit}`);
    rest -= count * size;
  }
  return parts.length > 0 ? parts.join(" ") : "0s";
}

/** The inverse of formatDuration: "1h 30m" as milliseconds. */
export function parseDuration(text) {
  const invalid = () => new RangeError(`not a duration: ${JSON.stringify(text)}`);
  if (typeof text !== "string" || text === "") throw invalid();
  let total = 0;
  let next = 0;
  for (const part of text.split(" ")) {
    const match = /^(\d+)([dhms])$/.exec(part);
    if (!match) throw invalid();
    const index = UNITS.findIndex(([unit]) => unit === match[2]);
    if (index < next) throw invalid();
    next = index + 1;
    total += Number(match[1]) * UNITS[index][1];
  }
  return total;
}
