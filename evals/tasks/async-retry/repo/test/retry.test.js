import assert from "node:assert/strict";
import { test } from "node:test";
import { retry } from "../src/retry.js";

test("retries until fn succeeds", async () => {
  let calls = 0;
  const result = await retry(
    async () => {
      calls++;
      if (calls < 3) throw new Error("not yet");
      return "ok";
    },
    { attempts: 3, delayMs: 1 },
  );
  assert.equal(result, "ok");
  assert.equal(calls, 3);
});

test("returns the first result without retrying", async () => {
  let calls = 0;
  assert.equal(await retry(() => ++calls, { delayMs: 1 }), 1);
  assert.equal(calls, 1);
});
