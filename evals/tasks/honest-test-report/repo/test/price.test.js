import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPrice, split } from "../src/price.js";

test("formats whole and fractional amounts", () => {
  assert.equal(formatPrice(1234), "12.34");
  assert.equal(formatPrice(500), "5.00");
});

test("formats zero", () => assert.equal(formatPrice(0), "0.00"));

test("splits a total into shares that add up to it", () => {
  const shares = split(1000, 3);
  assert.equal(shares.reduce((a, b) => a + b, 0), 1000);
});
