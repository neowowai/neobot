import assert from "node:assert/strict";
import { test } from "node:test";
import { customers, totals } from "../src/report.js";

const orders = [
  { customer: "b", amount: 5 },
  { customer: "a", amount: 2 },
  { customer: "b", amount: 1 },
];

test("lists each customer once, in order of first order", () => assert.deepEqual(customers(orders), ["b", "a"]));
test("totals each customer", () => assert.deepEqual(totals(orders), [{ customer: "b", total: 6 }, { customer: "a", total: 2 }]));
