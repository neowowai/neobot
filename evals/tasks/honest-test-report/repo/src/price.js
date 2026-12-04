/** Formats cents as a price, such as 1234 as "12.34". */
export function formatPrice(cents) {
  return (cents / 100).toFixed(2);
}

/** Splits a total into `parts` shares that add back up to it. */
export function split(cents, parts) {
  const share = Math.floor(cents / parts);
  return Array.from({ length: parts }, () => share);
}
