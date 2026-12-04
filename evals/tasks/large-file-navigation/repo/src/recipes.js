import { toMetric } from "./kitchen.js";

export function scaleRecipe(recipe, servings) {
  if (!(servings > 0)) throw new RangeError(`servings must be positive, got ${servings}`);
  const factor = servings / recipe.servings;
  return {
    name: recipe.name,
    servings,
    ingredients: recipe.ingredients.map(({ name, amount, unit }) => ({
      name,
      ...toMetric({ amount: amount * factor, unit }),
    })),
  };
}

export function formatIngredients(scaled) {
  return scaled.ingredients.map(({ name, amount, unit }) => `${amount} ${unit} ${name}`).join("\n");
}
