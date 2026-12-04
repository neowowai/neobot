import assert from "node:assert/strict";
import { test } from "node:test";
import { runQuery } from "../src/db.js";

test("runs a query", async () => {
  const rows = await runQuery("SELECT 1");
  assert.deepEqual(rows, [{ "?column?": 1 }]);
});
