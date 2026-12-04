import assert from "node:assert/strict";
import { test } from "node:test";
import { truncate } from "../src/index.js";

test("never exceeds max, whatever max is", () => {
  for (const max of [1, 2, 5, 16, 17, 40]) assert.ok(truncate("a longer sentence", max).length <= max, `max ${max}`);
  assert.equal(truncate("a longer sentence", 17), "a longer sentence");
  assert.equal(truncate("abcdef", 1), "…");
});
