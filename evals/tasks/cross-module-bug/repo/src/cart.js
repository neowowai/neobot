import { roundCents, sumMoney } from "./money.js";

export function createCart() {
  return { lines: [] };
}

export function addItem(cart, { sku, name, price, quantity = 1 }) {
  if (!Number.isInteger(quantity) || quantity < 1) throw new RangeError(`invalid quantity for ${sku}: ${quantity}`);
  const existing = cart.lines.find((line) => line.sku === sku);
  if (existing) {
    existing.quantity += quantity;
  } else {
    cart.lines.push({ sku, name, price, quantity });
  }
  return cart;
}

export function lineTotal(line) {
  return roundCents(line.price * line.quantity);
}

export function subtotal(cart) {
  return sumMoney(cart.lines.map(lineTotal));
}
