import { lineTotal } from "./cart.js";
import { formatMoney } from "./money.js";

export function formatReceipt(cart, totals) {
  const rows = cart.lines.map((line) => `${line.quantity} × ${line.name}  ${formatMoney(lineTotal(line))}`);
  rows.push(`Subtotal  ${formatMoney(totals.subtotal)}`);
  if (totals.discount > 0) rows.push(`Discount  -${formatMoney(totals.discount)}`);
  rows.push(`Tax  ${formatMoney(totals.tax)}`);
  rows.push(`Total  ${formatMoney(totals.total)}`);
  return rows.join("\n");
}
