export function roundCents(amount) {
  return Math.round(Number((amount * 100).toPrecision(12))) / 100;
}

export function formatMoney(amount) {
  return `$${roundCents(amount).toFixed(2)}`;
}

export function sumMoney(amounts) {
  return roundCents(amounts.reduce((total, amount) => total + amount, 0));
}
