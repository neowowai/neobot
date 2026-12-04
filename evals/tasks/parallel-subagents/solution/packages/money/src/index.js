/** Cents as text: 123456 is "1,234.56". */
export function formatCents(cents) {
  const sign = cents < 0 ? "-" : "";
  const whole = Math.floor(Math.abs(cents) / 100);
  const rest = Math.abs(cents) % 100;
  return `${sign}${whole.toLocaleString("en-US")}.${String(rest).padStart(2, "0")}`;
}

/** The sum of the amounts, in cents. */
export function sumCents(amounts) {
  return amounts.reduce((total, amount) => total + amount, 0);
}
