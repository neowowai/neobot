import assert from "node:assert/strict";
import { test } from "node:test";
import { daysBetween } from "../src/index.js";

test("counts across a leap day and a year", () => {
  assert.equal(daysBetween("2024-02-28", "2024-03-01"), 2);
  assert.equal(daysBetween("2025-12-31", "2026-12-31"), 365);
  assert.equal(daysBetween("2026-05-05", "2026-05-05"), 0);
});
