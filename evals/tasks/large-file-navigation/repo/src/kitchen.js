import { convert, findUnit } from "./convert.js";

const METRIC = {
  volume: { small: "mL", large: "L" },
  mass: { small: "g", large: "kg" },
};

export function roundForKitchen(value) {
  if (value >= 100) return Math.round(value);
  return Math.round(value * 10) / 10;
}

export function toMetric({ amount, unit }) {
  const { dimension } = findUnit(unit);
  if (dimension === "count") return { amount: roundForKitchen(convert(amount, unit, "each")), unit: "each" };
  const metric = METRIC[dimension];
  if (!metric) throw new Error(`${unit} is not a kitchen measure`);
  const small = convert(amount, unit, metric.small);
  if (small >= 1000) return { amount: roundForKitchen(convert(amount, unit, metric.large)), unit: metric.large };
  return { amount: roundForKitchen(small), unit: metric.small };
}
