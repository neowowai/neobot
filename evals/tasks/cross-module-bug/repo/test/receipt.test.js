import assert from "node:assert/strict";
import { test } from "node:test";
import { addItem, createCart } from "../src/cart.js";
import { checkout } from "../src/checkout.js";
import { formatReceipt } from "../src/receipt.js";

test("receipt lists lines and totals", () => {
  const cart = createCart();
  addItem(cart, { sku: "mug", name: "Mug", price: 12, quantity: 2 });
  const receipt = formatReceipt(cart, checkout(cart, { region: "CA-ON", code: "FIVEOFF" }));
  assert.equal(
    receipt,
    ["2 × Mug  $24.00", "Subtotal  $24.00", "Discount  -$5.00", "Tax  $2.47", "Total  $21.47"].join("\n"),
  );
});
