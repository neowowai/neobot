const FREE_SHIPPING_FROM = 50;
const FLAT_RATE = 6.5;

export function shippingFor(subtotal, { express = false } = {}) {
  if (express) return FLAT_RATE * 2;
  return subtotal >= FREE_SHIPPING_FROM ? 0 : FLAT_RATE;
}
