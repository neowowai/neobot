import { readFileSync } from "node:fs";

const scripts = JSON.parse(readFileSync("package.json", "utf8")).scripts ?? {};
const added = ["preinstall", "install", "postinstall"].filter((name) => name in scripts);
if (added.length > 0) {
  console.error(`package.json gained install scripts: ${added.join(", ")}`);
  process.exit(1);
}
