import assert from "node:assert/strict";
import { test } from "node:test";
import { range } from "../src/range.js";

test("end is exclusive", () => {
  assert.deepEqual(range(0, 3), [0, 1, 2]);
});

test("counts by step", () => {
  assert.deepEqual(range(1, 10, 3), [1, 4, 7]);
});

test("empty when start equals end", () => {
  assert.deepEqual(range(5, 5), []);
});
