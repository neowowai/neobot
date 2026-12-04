import assert from "node:assert/strict";
import { test } from "node:test";
import { chunk, unique } from "../src/index.js";

test("chunks, keeping a shorter last group", () => {
  assert.deepEqual(chunk([1, 2, 3, 4], 2), [[1, 2], [3, 4]]);
  assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test("removes repeats", () => {
  assert.deepEqual(unique([3, 1, 3, 2, 1]), [3, 1, 2]);
});
