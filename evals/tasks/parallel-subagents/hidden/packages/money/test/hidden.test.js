import assert from "node:assert/strict";
import { test } from "node:test";
import { formatCents } from "../src/index.js";

test("pads small and negative amounts", () => {
  assert.equal(formatCents(0), "0.00");
  assert.equal(formatCents(7), "0.07");
  assert.equal(formatCents(-1903), "-19.03");
  assert.equal(formatCents(100000000), "1,000,000.00");
});
