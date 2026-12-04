import assert from "node:assert/strict";
import { test } from "node:test";
import { cartSummary } from "../src/cart.js";
import { dailyReport } from "../src/report.js";

test("cart summary totals price times quantity", () => {
  assert.deepEqual(cartSummary([{ price: 2, quantity: 3 }, { price: 1.5, quantity: 2 }]), { count: 2, total: 9 });
});

test("daily report lists each order", () => {
  assert.equal(dailyReport([{ id: "a", items: [{ price: 1, quantity: 1 }] }]), "a: 1.00");
});
