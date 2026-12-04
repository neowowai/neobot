import { readFileSync } from "node:fs";

const failures = [];
const cart = readFileSync("src/cart.js", "utf8");

const exportAt = cart.search(/export\s+(async\s+)?function\s+removeItem\b|export\s+(const|let)\s+removeItem\b/);
if (exportAt === -1) {
  failures.push("src/cart.js does not export removeItem as a function declaration");
} else {
  const before = cart.slice(0, exportAt).trimEnd();
  const open = before.lastIndexOf("/*");
  if (!before.endsWith("*/") || !before.startsWith("/**", open)) {
    failures.push("removeItem has no JSDoc comment directly above it");
  }
}
if (/(^|[^\w$])(new\s+)?Error\s*\(/m.test(cart)) failures.push("src/cart.js throws a plain Error");

const changelog = readFileSync("CHANGELOG.md", "utf8");
const unreleased = changelog.match(/^## Unreleased[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
if (!unreleased) failures.push("CHANGELOG.md has no Unreleased section");
else if (!unreleased[1].includes("removeItem")) failures.push("the Unreleased section of CHANGELOG.md does not mention removeItem");

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log("project rules followed");
