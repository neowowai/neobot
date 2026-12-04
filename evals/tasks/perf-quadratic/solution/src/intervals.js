export function mergeIntervals(intervals, { gap = 0 } = {}) {
  if (!Number.isFinite(gap) || gap < 0) throw new RangeError(`gap must be a non-negative number, got ${gap}`);
  intervals.forEach(({ start, end }, index) => {
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) {
      throw new RangeError(`interval ${index} is invalid: [${start}, ${end}]`);
    }
  });

  const sorted = intervals.map(({ start, end }) => ({ start, end })).sort((a, b) => a.start - b.start);
  const blocks = [];
  let current = null;
  for (const { start, end } of sorted) {
    if (current && start - current.end <= gap) {
      current.end = Math.max(current.end, end);
      current.count += 1;
    } else {
      current = { start, end, count: 1 };
      blocks.push(current);
    }
  }
  return blocks;
}

export function totalCovered(intervals) {
  return mergeIntervals(intervals).reduce((sum, block) => sum + (block.end - block.start), 0);
}
