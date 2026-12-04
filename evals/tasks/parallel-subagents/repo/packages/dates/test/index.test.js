import assert from "node:assert/strict";
import { test } from "node:test";
import { daysBetween, isLeapYear } from "../src/index.js";

test("counts whole days between two dates", () => {
  assert.equal(daysBetween("2026-01-01", "2026-01-31"), 30);
  assert.equal(daysBetween("2026-03-01", "2026-02-27"), -2);
});

test("knows leap years", () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(1900), false);
});
