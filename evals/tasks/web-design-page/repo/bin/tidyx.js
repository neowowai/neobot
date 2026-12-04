#!/usr/bin/env node
import { sort, undo } from "../src/tidy.js";

const [command, folder, ...rest] = process.argv.slice(2);
const by = rest[rest.indexOf("--by") + 1] ?? "type";
const dryRun = rest.includes("--dry-run");

if (command === "sort" && folder) {
  for (const move of await sort(folder, { by, dryRun })) console.log(`${move.from} -> ${move.to}`);
} else if (command === "undo" && folder) {
  console.log(`${await undo(folder)} files put back`);
} else {
  console.log("usage: tidyx sort <folder> [--by type|month|size] [--dry-run]\n       tidyx undo <folder>");
  process.exitCode = command ? 1 : 0;
}
