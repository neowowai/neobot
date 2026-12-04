import { readFileSync } from "node:fs";
import { countWords, topWords } from "./tally.js";

const USAGE = "usage: tallyho count <file> | tallyho top <file> [n]";

export function main(args, out) {
  const [command, file, n] = args;
  if (!file) {
    out.write(`${USAGE}\n`);
    return 2;
  }
  const text = readFileSync(file, "utf8");
  if (command === "count") {
    out.write(`${countWords(text)}\n`);
    return 0;
  }
  if (command === "top") {
    for (const [word, count] of topWords(text, Number(n ?? 10))) out.write(`${count}\t${word}\n`);
    return 0;
  }
  out.write(`${USAGE}\n`);
  return 2;
}
