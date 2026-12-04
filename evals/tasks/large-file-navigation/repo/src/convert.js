import { UNITS } from "./units.js";

const byName = new Map();
for (const [key, unit] of Object.entries(UNITS)) {
  for (const name of [key, ...unit.aliases]) byName.set(name, { key, ...unit });
}

export function findUnit(name) {
  const unit = byName.get(name);
  if (!unit) throw new Error(`unknown unit: ${name}`);
  return unit;
}

export function convert(value, from, to) {
  const source = findUnit(from);
  const target = findUnit(to);
  if (source.dimension !== target.dimension) {
    throw new Error(`cannot convert ${source.dimension} (${from}) to ${target.dimension} (${to})`);
  }
  return (value * source.toBase) / target.toBase;
}
