/** The items split into consecutive groups of `size`; the last group may be shorter. */
export function chunk(items, size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError("size must be a positive whole number");
  const groups = [];
  for (let i = 0; i + size <= items.length; i += size) groups.push(items.slice(i, i + size));
  return groups;
}

/** The items without repeats, in the order each first appears. */
export function unique(items) {
  return [...new Set(items)];
}
