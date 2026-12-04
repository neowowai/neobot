import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, cartTotal, createCart, updateQuantity } from "../src/cart.js";
import { AppError } from "../src/errors.js";

test("addItem merges lines with the same SKU", () => {
  let cart = addItem(createCart(), { sku: "A", price: 2 });
  cart = addItem(cart, { sku: "A", price: 2, quantity: 2 });
  assert.deepEqual(cart.items, [{ sku: "A", price: 2, quantity: 3 }]);
});

test("addItem does not modify the cart it is given", () => {
  const cart = createCart();
  addItem(cart, { sku: "A", price: 2 });
  assert.deepEqual(cart.items, []);
});

test("updateQuantity rejects unknown SKUs", () => {
  assert.throws(() => updateQuantity(createCart(), "A", 1), (err) => err instanceof AppError && err.code === "ITEM_NOT_FOUND");
});

test("cartTotal applies the discount and rounds to cents", () => {
  const cart = addItem(addItem(createCart(), { sku: "A", price: 3.33, quantity: 3 }), { sku: "B", price: 1 });
  assert.equal(cartTotal(cart), 10.99);
  assert.equal(cartTotal(cart, 0.1), 9.89);
});

test("cartTotal rejects a discount of 1 or more", () => {
  assert.throws(() => cartTotal(createCart(), 1), (err) => err instanceof AppError && err.code === "INVALID_DISCOUNT");
});
