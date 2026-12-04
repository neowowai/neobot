import { calculateTotal } from "./math.js";

export function dailyReport(orders) {
  return orders.map((order) => `${order.id}: ${calculateTotal(order.items).toFixed(2)}`).join("\n");
}
