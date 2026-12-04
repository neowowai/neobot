import assert from "node:assert/strict";
import { test } from "node:test";
import { chunk } from "../src/index.js";

test("handles empty lists, large sizes and bad sizes", () => {
  assert.deepEqual(chunk([], 3), []);
  assert.deepEqual(chunk([1, 2], 5), [[1, 2]]);
  assert.deepEqual(chunk([1, 2, 3], 1), [[1], [2], [3]]);
  assert.throws(() => chunk([1], 0), RangeError);
});
