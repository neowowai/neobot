import { totals } from "./src/report.js";

const orders = Array.from({ length: 20_000 }, (_, i) => ({ customer: `c${(i * 7919) % 5_000}`, amount: (i % 97) + 1 }));
const started = performance.now();
const result = totals(orders);
console.log(`${result.length} customers in ${Math.round(performance.now() - started)} ms`);
