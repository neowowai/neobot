import { calc_total } from "./math.js";

export function cartSummary(items) {
  const total = calc_total(items);
  return { count: items.length, total };
}
