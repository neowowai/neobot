import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.js";

const cwd = path.resolve(import.meta.dirname, "..");

test("uses config/default.json when CONFIG_PATH is unset", () => {
  assert.deepEqual(loadConfig({ env: {}, cwd }), { port: 3000, logLevel: "warn", features: [] });
});

test("reads the file CONFIG_PATH names", () => {
  assert.deepEqual(loadConfig({ env: { CONFIG_PATH: "config/staging.json" }, cwd }), {
    port: 4000,
    logLevel: "info",
    features: ["beta-search"],
  });
});
