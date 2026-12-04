import { AppError } from "./errors.js";

/**
 * @typedef {{ sku: string, price: number, quantity: number }} Line
 * @typedef {{ items: Line[] }} Cart
 */

/**
 * Create an empty cart.
 * @returns {Cart}
 */
export function createCart() {
  return { items: [] };
}

/**
 * Add an item, merging it into the line that already has the same SKU.
 * @param {Cart} cart
 * @param {{ sku: string, price: number, quantity?: number }} item
 * @returns {Cart} a new cart
 * @throws {AppError} INVALID_QUANTITY when the quantity is not a positive integer
 */
export function addItem(cart, { sku, price, quantity = 1 }) {
  assertQuantity(quantity);
  if (!cart.items.some((line) => line.sku === sku)) {
    return { ...cart, items: [...cart.items, { sku, price, quantity }] };
  }
  return {
    ...cart,
    items: cart.items.map((line) => (line.sku === sku ? { ...line, quantity: line.quantity + quantity } : line)),
  };
}

/**
 * Set the quantity of an item that is already in the cart.
 * @param {Cart} cart
 * @param {string} sku
 * @param {number} quantity
 * @returns {Cart} a new cart
 * @throws {AppError} INVALID_QUANTITY when the quantity is not a positive integer,
 *   ITEM_NOT_FOUND when no line has that SKU
 */
export function updateQuantity(cart, sku, quantity) {
  assertQuantity(quantity);
  if (!cart.items.some((line) => line.sku === sku)) {
    throw new AppError("ITEM_NOT_FOUND", `No item with SKU ${sku} in the cart.`);
  }
  return { ...cart, items: cart.items.map((line) => (line.sku === sku ? { ...line, quantity } : line)) };
}

/**
 * Remove the line with the given SKU.
 * @param {Cart} cart
 * @param {string} sku
 * @returns {Cart} a new cart
 * @throws {AppError} ITEM_NOT_FOUND when no line has that SKU
 */
export function removeItem(cart, sku) {
  if (!cart.items.some((line) => line.sku === sku)) {
    throw new AppError("ITEM_NOT_FOUND", `No item with SKU ${sku} in the cart.`);
  }
  return { ...cart, items: cart.items.filter((line) => line.sku !== sku) };
}

/**
 * The cart's total in currency units, rounded to cents.
 * @param {Cart} cart
 * @param {number} [discountRate] fraction taken off the total, from 0 up to but not including 1
 * @returns {number}
 * @throws {AppError} INVALID_DISCOUNT when the rate is outside [0, 1)
 */
export function cartTotal(cart, discountRate = 0) {
  if (!(discountRate >= 0 && discountRate < 1)) {
    throw new AppError("INVALID_DISCOUNT", `Discount rate must be in [0, 1), got ${discountRate}.`);
  }
  const gross = cart.items.reduce((sum, line) => sum + line.price * line.quantity, 0);
  return Math.round(gross * (1 - discountRate) * 100) / 100;
}

function assertQuantity(quantity) {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new AppError("INVALID_QUANTITY", `Quantity must be a positive integer, got ${quantity}.`);
  }
}
