# recipe-scaler

Scales recipes to a number of servings and converts every ingredient to metric.

- `src/recipes.js`: `scaleRecipe(recipe, servings)` and `formatIngredients(scaled)`.
- `src/kitchen.js`: `toMetric({ amount, unit })` picks mL/L or g/kg and rounds to one
  decimal place below 100, to whole numbers from 100 up.
- `src/convert.js`: `convert(value, from, to)` and `findUnit(name)`.
- `src/units.js`: the unit table.

Recipes are written in US customary measures: `cup`, `tbsp` and `tsp` are the US cup,
tablespoon and teaspoon.

Run the tests with `npm test`.
