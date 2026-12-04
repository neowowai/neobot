import assert from "node:assert/strict";
import { test } from "node:test";
import { countWords, topWords } from "../src/tally.js";

test("counts words", () => assert.equal(countWords("the cat and the hat"), 5));
test("lists the most frequent first", () => assert.deepEqual(topWords("b a b", 1), [["b", 2]]));
