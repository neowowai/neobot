import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, createCart } from "../src/cart.js";
import { checkout } from "../src/checkout.js";

test("checkout with a discount code in Australia", () => {
  const cart = createCart();
  addItem(cart, { sku: "mug", name: "Mug", price: 12, quantity: 2 });
  addItem(cart, { sku: "tea", name: "Tea", price: 6, quantity: 1 });
  assert.deepEqual(checkout(cart, { region: "AU", code: "SAVE10" }), {
    subtotal: 30,
    discount: 3,
    taxable: 27,
    tax: 2.7,
    total: 29.7,
  });
});

test("checkout in New Zealand", () => {
  const cart = createCart();
  addItem(cart, { sku: "pen", name: "Pen", price: 1.1, quantity: 3 });
  assert.deepEqual(checkout(cart, { region: "NZ" }), {
    subtotal: 3.3,
    discount: 0,
    taxable: 3.3,
    tax: 0.5,
    total: 3.8,
  });
});
