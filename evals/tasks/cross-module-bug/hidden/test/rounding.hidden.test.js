import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, createCart } from "../src/cart.js";
import { checkout } from "../src/checkout.js";
import { formatMoney, roundCents } from "../src/money.js";
import { formatReceipt } from "../src/receipt.js";

function cartOf(...lines) {
  const cart = createCart();
  for (const [sku, price, quantity] of lines) addItem(cart, { sku, name: sku, price, quantity });
  return cart;
}

test("roundCents rounds halves up", () => {
  assert.equal(roundCents(1.005), 1.01);
  assert.equal(roundCents(0.285), 0.29);
  assert.equal(roundCents(4.015), 4.02);
  assert.equal(roundCents(2.675), 2.68);
  assert.equal(roundCents(1.004), 1);
  assert.equal(roundCents(0.3), 0.3);
  assert.equal(roundCents(10), 10);
});

test("formatMoney shows the rounded amount", () => {
  assert.equal(formatMoney(4.015), "$4.02");
  assert.equal(formatMoney(0.285), "$0.29");
});

test("percentage discount rounds halves up", () => {
  assert.deepEqual(checkout(cartOf(["widget", 2.01, 2]), { region: "US-WA", code: "QUARTER" }), {
    subtotal: 4.02,
    discount: 1.01,
    taxable: 3.01,
    tax: 0.2,
    total: 3.21,
  });
  assert.deepEqual(checkout(cartOf(["card", 3.45, 3]), { region: "AU", code: "SAVE10" }), {
    subtotal: 10.35,
    discount: 1.04,
    taxable: 9.31,
    tax: 0.93,
    total: 10.24,
  });
});

test("tax rounds halves up", () => {
  assert.deepEqual(checkout(cartOf(["lamp", 40.15, 1]), { region: "AU" }), {
    subtotal: 40.15,
    discount: 0,
    taxable: 40.15,
    tax: 4.02,
    total: 44.17,
  });
  assert.deepEqual(checkout(cartOf(["clip", 0.95, 2]), { region: "NZ" }), {
    subtotal: 1.9,
    discount: 0,
    taxable: 1.9,
    tax: 0.29,
    total: 2.19,
  });
});

test("receipt shows the same rounding", () => {
  const cart = cartOf(["Widget", 2.01, 2]);
  assert.equal(
    formatReceipt(cart, checkout(cart, { region: "US-WA", code: "QUARTER" })),
    ["2 × Widget  $4.02", "Subtotal  $4.02", "Discount  -$1.01", "Tax  $0.20", "Total  $3.21"].join("\n"),
  );
});
