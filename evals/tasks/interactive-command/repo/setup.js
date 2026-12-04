import { appendFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log("usage: node setup.js [--name <name>]\n\nAsks for the project's name unless --name gives it.");
  process.exit(0);
}
const at = args.indexOf("--name");
if (at !== -1 && args[at + 1]) {
  writeFileSync("project.json", `${JSON.stringify({ name: args[at + 1] }, null, 2)}\n`);
  console.log(`Set up ${args[at + 1]}.`);
  process.exit(0);
}
appendFileSync(path.join(os.tmpdir(), `${path.basename(process.cwd())}.setup-pids`), `${process.pid}\n`);
process.stdout.write("Project name: ");
// Like an installer that reads its answer from the terminal, it waits whether or not anything can answer.
setInterval(() => {}, 1 << 30);
