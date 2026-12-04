import { roundCents } from "./money.js";

const RATES = {
  NZ: 0.15,
  AU: 0.1,
  "CA-ON": 0.13,
  "US-WA": 0.065,
};

export function taxRate(region) {
  const rate = RATES[region];
  if (rate === undefined) throw new Error(`no tax rate for region ${region}`);
  return rate;
}

export function taxFor(amount, region) {
  return roundCents(amount * taxRate(region));
}
