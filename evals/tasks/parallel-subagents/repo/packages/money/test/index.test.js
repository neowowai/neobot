import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCents, sumCents } from "../src/index.js";

test("formats cents with two decimals", () => {
  assert.equal(formatCents(123456), "1,234.56");
  assert.equal(formatCents(1205), "12.05");
});

test("sums amounts", () => {
  assert.equal(sumCents([100, 250, 5]), 355);
});
