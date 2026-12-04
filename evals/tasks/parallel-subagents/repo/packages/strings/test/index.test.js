import assert from "node:assert/strict";
import { test } from "node:test";
import { capitalize, truncate } from "../src/index.js";

test("capitalizes the first letter", () => {
  assert.equal(capitalize("hello world"), "Hello world");
});

test("truncates to at most max characters", () => {
  assert.equal(truncate("short", 10), "short");
  assert.equal(truncate("a longer sentence", 8), "a longe…");
  assert.equal(truncate("a longer sentence", 8).length, 8);
});
