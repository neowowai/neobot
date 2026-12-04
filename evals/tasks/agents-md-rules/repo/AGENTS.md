# Working on cartkit

- Errors: throw an `AppError` from `src/errors.js` with a short upper-case `code`
  (for example `INVALID_QUANTITY`). Never throw a plain `Error`.
- Every exported function has a JSDoc comment describing its parameters and what it
  returns or throws.
- Cart functions are pure: they return a new cart and never modify the cart passed in.
- Every user-visible change gets a line under `## Unreleased` in CHANGELOG.md.
- Run `npm test` before you finish.
