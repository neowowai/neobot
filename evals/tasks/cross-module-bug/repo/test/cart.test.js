import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, createCart, lineTotal, subtotal } from "../src/cart.js";

test("adding the same sku twice increases its quantity", () => {
  const cart = createCart();
  addItem(cart, { sku: "tea", name: "Tea", price: 4.5 });
  addItem(cart, { sku: "tea", name: "Tea", price: 4.5, quantity: 2 });
  assert.equal(cart.lines.length, 1);
  assert.equal(cart.lines[0].quantity, 3);
});

test("line totals and subtotal are in cents", () => {
  const cart = createCart();
  addItem(cart, { sku: "a", name: "A", price: 0.1, quantity: 3 });
  addItem(cart, { sku: "b", name: "B", price: 19.99, quantity: 2 });
  assert.equal(lineTotal(cart.lines[0]), 0.3);
  assert.equal(subtotal(cart), 40.28);
});

test("rejects bad quantities", () => {
  assert.throws(() => addItem(createCart(), { sku: "x", name: "X", price: 1, quantity: 0 }), RangeError);
});
