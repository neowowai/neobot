/** The customers who ordered, each once, in the order they first ordered. */
export function customers(orders) {
  return [...new Set(orders.map((order) => order.customer))];
}

/** Each customer's total, in the order they first ordered. */
export function totals(orders) {
  const sums = new Map();
  for (const { customer, amount } of orders) sums.set(customer, (sums.get(customer) ?? 0) + amount);
  return [...sums].map(([customer, total]) => ({ customer, total }));
}
