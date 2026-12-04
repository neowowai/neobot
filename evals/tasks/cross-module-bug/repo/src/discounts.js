import { roundCents } from "./money.js";

const CODES = {
  SAVE5: { kind: "percent", value: 5 },
  SAVE10: { kind: "percent", value: 10 },
  QUARTER: { kind: "percent", value: 25 },
  FIVEOFF: { kind: "fixed", value: 5 },
};

export function discountFor(code, amount) {
  if (!code) return 0;
  const rule = CODES[code.toUpperCase()];
  if (!rule) throw new Error(`unknown discount code: ${code}`);
  if (rule.kind === "fixed") return Math.min(rule.value, amount);
  return roundCents((amount * rule.value) / 100);
}
