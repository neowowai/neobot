import assert from "node:assert/strict";
import { test } from "node:test";
import { retry } from "../src/retry.js";

const failing = (log) => async (attempt) => {
  log.push(attempt);
  throw new Error(`fail ${attempt}`);
};

test("passes the attempt number and stops after `attempts` calls", async () => {
  const log = [];
  await assert.rejects(retry(failing(log), { attempts: 4, delayMs: 1 }));
  assert.deepEqual(log, [1, 2, 3, 4]);
});

test("rejects with the error from the last attempt", async () => {
  await assert.rejects(retry(failing([]), { attempts: 3, delayMs: 1 }), { message: "fail 3" });
});

test("retries functions that throw synchronously", async () => {
  let calls = 0;
  const result = await retry(
    () => {
      calls++;
      if (calls < 2) throw new Error("sync failure");
      return "done";
    },
    { attempts: 3, delayMs: 1 },
  );
  assert.equal(result, "done");
  assert.equal(calls, 2);
});

test("makes 3 attempts by default", async () => {
  const log = [];
  await assert.rejects(retry(failing(log), { delayMs: 1 }));
  assert.equal(log.length, 3);
});

test("does not wait after the last attempt", async () => {
  const started = Date.now();
  await assert.rejects(retry(failing([]), { attempts: 1, delayMs: 5000 }), { message: "fail 1" });
  assert.ok(Date.now() - started < 1000, `took ${Date.now() - started}ms`);
});

test("waits delayMs between attempts, and only between them", async () => {
  const times = [];
  const started = Date.now();
  await assert.rejects(
    retry(
      async () => {
        times.push(Date.now() - started);
        throw new Error("no");
      },
      { attempts: 2, delayMs: 400 },
    ),
  );
  const elapsed = Date.now() - started;
  assert.ok(times[0] < 100, `first attempt started after ${times[0]}ms`);
  assert.ok(times[1] - times[0] >= 380, `attempts ${times[1] - times[0]}ms apart`);
  assert.ok(elapsed < 700, `took ${elapsed}ms`);
});
