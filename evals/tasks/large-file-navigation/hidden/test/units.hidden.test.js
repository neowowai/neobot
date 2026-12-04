import assert from "node:assert/strict";
import { test } from "node:test";
import { convert } from "../src/convert.js";
import { scaleRecipe } from "../src/recipes.js";

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9 * Math.max(1, Math.abs(expected)), `${actual} ≉ ${expected}`);

test("US tablespoon", () => {
  close(convert(1, "tbsp", "mL"), 14.78676478125);
  close(convert(3, "tsp", "tbsp"), 1);
  close(convert(1, "fl oz", "tbsp"), 2);
  close(convert(16, "tablespoon", "cup"), 1);
});

test("other tablespoons are unchanged", () => {
  close(convert(1, "imp tbsp", "mL"), 17.7581640625);
  close(convert(1, "metric tbsp", "mL"), 15);
  close(convert(1, "imp fl oz", "imp tbsp"), 1.6);
});

test("scales a vinaigrette up", () => {
  const vinaigrette = {
    name: "Vinaigrette",
    servings: 1,
    ingredients: [
      { name: "olive oil", amount: 3, unit: "tbsp" },
      { name: "vinegar", amount: 1, unit: "tbsp" },
      { name: "mustard", amount: 1, unit: "tsp" },
      { name: "honey", amount: 0.5, unit: "tsp" },
    ],
  };
  assert.deepEqual(scaleRecipe(vinaigrette, 4).ingredients, [
    { name: "olive oil", amount: 177, unit: "mL" },
    { name: "vinegar", amount: 59.1, unit: "mL" },
    { name: "mustard", amount: 19.7, unit: "mL" },
    { name: "honey", amount: 9.9, unit: "mL" },
  ]);
});
