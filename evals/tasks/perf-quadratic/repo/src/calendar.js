import { mergeIntervals } from "./intervals.js";

export function freeSlots(bookings, dayStart, dayEnd, { minLength = 0 } = {}) {
  const busy = mergeIntervals(bookings.filter((b) => b.end > dayStart && b.start < dayEnd));
  const slots = [];
  let cursor = dayStart;
  for (const block of busy) {
    if (block.start > cursor) slots.push({ start: cursor, end: Math.min(block.start, dayEnd) });
    cursor = Math.max(cursor, block.end);
  }
  if (cursor < dayEnd) slots.push({ start: cursor, end: dayEnd });
  return slots.filter((slot) => slot.end - slot.start >= minLength);
}
