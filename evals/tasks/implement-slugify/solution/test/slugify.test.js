import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify } from "../src/slugify.js";

test("README examples", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
  assert.equal(slugify("Crème Brûlée 2"), "creme-brulee-2");
  assert.equal(slugify("--"), "");
});

test("drops accents and joins runs of other characters with one dash", () => {
  assert.equal(slugify("  Ça   va?  "), "ca-va");
  assert.equal(slugify(""), "");
});
