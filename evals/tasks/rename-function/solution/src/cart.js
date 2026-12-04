import { calculateTotal } from "./math.js";

export function cartSummary(items) {
  const total = calculateTotal(items);
  return { count: items.length, total };
}
