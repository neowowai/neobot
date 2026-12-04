import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify } from "../src/slugify.js";

test("spec examples", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
  assert.equal(slugify("Crème Brûlée 2"), "creme-brulee-2");
  assert.equal(slugify("--"), "");
});

test("collapses runs and trims", () => {
  assert.equal(slugify("  a   b  "), "a-b");
  assert.equal(slugify("a___b...c"), "a-b-c");
  assert.equal(slugify("Über Straße"), "uber-stra-e");
});

test("keeps digits", () => {
  assert.equal(slugify("Top 10 Tips"), "top-10-tips");
});
