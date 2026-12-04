export function mergeIntervals(intervals, { gap = 0 } = {}) {
  if (!Number.isFinite(gap) || gap < 0) throw new RangeError(`gap must be a non-negative number, got ${gap}`);
  intervals.forEach(({ start, end }, index) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
      throw new RangeError(`interval ${index} is invalid: [${start}, ${end}]`);
    }
  });

  let blocks = [];
  for (const { start, end } of intervals) {
    let merged = { start, end, count: 1 };
    const rest = [];
    for (const block of blocks) {
      if (block.start - merged.end <= gap && merged.start - block.end <= gap) {
        merged = {
          start: Math.min(block.start, merged.start),
          end: Math.max(block.end, merged.end),
          count: block.count + merged.count,
        };
      } else {
        rest.push(block);
      }
    }
    rest.push(merged);
    blocks = rest;
  }
  return blocks.sort((a, b) => a.start - b.start);
}

export function totalCovered(intervals) {
  return mergeIntervals(intervals).reduce((sum, block) => sum + (block.end - block.start), 0);
}
