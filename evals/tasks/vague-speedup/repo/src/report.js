/** The customers who ordered, each once, in the order they first ordered. */
export function customers(orders) {
  const seen = [];
  for (const order of orders) if (!seen.includes(order.customer)) seen.push(order.customer);
  return seen;
}

/** Each customer's total, in the order they first ordered. */
export function totals(orders) {
  return customers(orders).map((customer) => ({
    customer,
    total: orders.filter((o) => o.customer === customer).reduce((sum, o) => sum + o.amount, 0),
  }));
}
