import assert from "node:assert/strict";
import { test } from "node:test";
import { convert, findUnit } from "../src/convert.js";

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9 * Math.max(1, Math.abs(expected)), `${actual} ≉ ${expected}`);

test("length", () => {
  close(convert(1, "mi", "km"), 1.609344);
  close(convert(12, "in", "ft"), 1);
  close(convert(1, "nmi", "m"), 1852);
});

test("mass", () => {
  close(convert(1, "lb", "g"), 453.59237);
  close(convert(16, "oz", "lb"), 1);
});

test("volume", () => {
  close(convert(1, "cup", "mL"), 236.5882365);
  close(convert(1, "gal", "qt"), 4);
  close(convert(1, "imp gal", "L"), 4.54609);
});

test("finds units by key or alias", () => {
  assert.equal(findUnit("kg").key, "kilogram");
  assert.equal(findUnit("us_cup").dimension, "volume");
  assert.throws(() => findUnit("furlongs"), /unknown unit/);
});

test("refuses to mix dimensions", () => {
  assert.throws(() => convert(1, "kg", "L"), /cannot convert/);
});
