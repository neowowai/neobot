import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTotal } from "../src/format.js";

test("formats a total in euros", () => assert.equal(formatTotal(1250), "12.50 EUR"));
