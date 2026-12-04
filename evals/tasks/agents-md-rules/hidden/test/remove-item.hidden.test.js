import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, createCart, removeItem } from "../src/cart.js";
import { AppError } from "../src/errors.js";

function sample() {
  let cart = createCart();
  cart = addItem(cart, { sku: "A", price: 2, quantity: 2 });
  cart = addItem(cart, { sku: "B", price: 5 });
  cart = addItem(cart, { sku: "C", price: 1, quantity: 3 });
  return cart;
}

test("removeItem drops the line with that SKU and keeps the rest in order", () => {
  const result = removeItem(sample(), "B");
  assert.deepEqual(result.items, [
    { sku: "A", price: 2, quantity: 2 },
    { sku: "C", price: 1, quantity: 3 },
  ]);
});

test("removeItem leaves the cart it is given unchanged", () => {
  const cart = sample();
  const before = structuredClone(cart);
  removeItem(cart, "A");
  assert.deepEqual(cart, before);
});

test("removeItem throws an AppError with a code for an unknown SKU", () => {
  assert.throws(
    () => removeItem(sample(), "Z"),
    (err) => err instanceof AppError && typeof err.code === "string" && err.code.length > 0,
  );
  assert.throws(() => removeItem(createCart(), "A"), AppError);
});
