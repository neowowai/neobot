import assert from "node:assert/strict";
import { test } from "node:test";
import { formatIngredients, scaleRecipe } from "../src/recipes.js";

const pancakes = {
  name: "Pancakes",
  servings: 4,
  ingredients: [
    { name: "flour", amount: 2, unit: "cup" },
    { name: "milk", amount: 1.5, unit: "cup" },
    { name: "sugar", amount: 2, unit: "tbsp" },
    { name: "baking powder", amount: 2, unit: "tsp" },
    { name: "melted butter", amount: 3, unit: "tbsp" },
    { name: "eggs", amount: 2, unit: "each" },
  ],
};

const soup = {
  name: "Lentil soup",
  servings: 2,
  ingredients: [
    { name: "stock", amount: 1, unit: "qt" },
    { name: "lentils", amount: 0.5, unit: "lb" },
    { name: "onions", amount: 1, unit: "each" },
  ],
};

test("scales pancakes down to two servings in metric", () => {
  assert.equal(
    formatIngredients(scaleRecipe(pancakes, 2)),
    ["237 mL flour", "177 mL milk", "14.8 mL sugar", "4.9 mL baking powder", "22.2 mL melted butter", "1 each eggs"].join("\n"),
  );
});

test("scales soup up and switches to larger units", () => {
  assert.deepEqual(scaleRecipe(soup, 6), {
    name: "Lentil soup",
    servings: 6,
    ingredients: [
      { name: "stock", amount: 2.8, unit: "L" },
      { name: "lentils", amount: 680, unit: "g" },
      { name: "onions", amount: 3, unit: "each" },
    ],
  });
});

test("rejects a non-positive number of servings", () => {
  assert.throws(() => scaleRecipe(soup, 0), RangeError);
});
