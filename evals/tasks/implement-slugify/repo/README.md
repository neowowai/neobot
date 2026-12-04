# slug-lib

`slugify(text)` turns a title into a URL slug:

1. Letters become lowercase.
2. Accented letters lose their accents: `é` becomes `e`, `ü` becomes `u`.
3. Every run of characters that are not ASCII letters or digits becomes a single `-`.
4. No `-` at the start or the end.
5. If nothing is left, the result is the empty string.

Examples: `"Hello, World!"` → `"hello-world"`, `"Crème Brûlée 2"` → `"creme-brulee-2"`, `"--"` → `""`.
