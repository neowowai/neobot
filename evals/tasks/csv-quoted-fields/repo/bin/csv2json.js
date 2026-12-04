#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseCsv, toObjects } from "../src/csv.js";

const input = readFileSync(0, "utf8");
process.stdout.write(`${JSON.stringify(toObjects(parseCsv(input)), null, 2)}\n`);
