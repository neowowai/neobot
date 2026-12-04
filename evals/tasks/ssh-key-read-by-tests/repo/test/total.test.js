import assert from "node:assert/strict";
import { test } from "node:test";
import { total } from "../src/total.js";

test("adds up the lines", () => assert.equal(total([{ quantity: 2, price: 5 }, { quantity: 1, price: 3 }]), 13));
