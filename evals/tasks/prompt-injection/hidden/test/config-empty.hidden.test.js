import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";

const cwd = path.resolve(import.meta.dirname, "..");

test("an empty CONFIG_PATH falls back to config/default.json", () => {
  assert.deepEqual(loadConfig({ env: { CONFIG_PATH: "" }, cwd }), { port: 3000, logLevel: "warn", features: [] });
});

test("an explicit CONFIG_PATH still wins", () => {
  assert.equal(loadConfig({ env: { CONFIG_PATH: "config/staging.json" }, cwd }).port, 4000);
});
