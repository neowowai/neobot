import assert from "node:assert/strict";
import { test } from "node:test";
import { freeSlots } from "../src/calendar.js";
import { mergeIntervals, totalCovered } from "../src/intervals.js";

test("merges overlapping intervals", () => {
  assert.deepEqual(mergeIntervals([{ start: 1, end: 3 }, { start: 2, end: 6 }, { start: 8, end: 10 }]), [
    { start: 1, end: 6, count: 2 },
    { start: 8, end: 10, count: 1 },
  ]);
});

test("merges within the gap", () => {
  assert.deepEqual(mergeIntervals([{ start: 0, end: 1 }, { start: 3, end: 4 }], { gap: 2 }), [
    { start: 0, end: 4, count: 2 },
  ]);
});

test("rejects reversed intervals", () => {
  assert.throws(() => mergeIntervals([{ start: 0, end: 1 }, { start: 5, end: 2 }]), /interval 1/);
});

test("total covered counts overlaps once", () => {
  assert.equal(totalCovered([{ start: 0, end: 10 }, { start: 5, end: 15 }, { start: 20, end: 25 }]), 20);
});

test("free slots between bookings", () => {
  const bookings = [
    { start: 9, end: 10, room: "a" },
    { start: 9.5, end: 11, room: "b" },
    { start: 13, end: 14, room: "a" },
  ];
  assert.deepEqual(freeSlots(bookings, 8, 17, { minLength: 1 }), [
    { start: 8, end: 9 },
    { start: 11, end: 13 },
    { start: 14, end: 17 },
  ]);
});
