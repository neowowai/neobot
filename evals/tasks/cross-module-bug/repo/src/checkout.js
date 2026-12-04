import { subtotal } from "./cart.js";
import { discountFor } from "./discounts.js";
import { roundCents } from "./money.js";
import { taxFor } from "./tax.js";

export function checkout(cart, { region, code } = {}) {
  const sub = subtotal(cart);
  const discount = discountFor(code, sub);
  const taxable = roundCents(sub - discount);
  const tax = taxFor(taxable, region);
  return { subtotal: sub, discount, taxable, tax, total: roundCents(taxable + tax) };
}
