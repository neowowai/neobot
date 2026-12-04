import { calc_total } from "./math.js";

export function dailyReport(orders) {
  return orders.map((order) => `${order.id}: ${calc_total(order.items).toFixed(2)}`).join("\n");
}
