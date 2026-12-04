import assert from "node:assert/strict";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { freeSlots } from "../src/calendar.js";
import { mergeIntervals, totalCovered } from "../src/intervals.js";

function reference(intervals, gap = 0) {
  let blocks = [];
  for (const { start, end } of intervals) {
    let merged = { start, end, count: 1 };
    const rest = [];
    for (const block of blocks) {
      if (block.start - merged.end <= gap && merged.start - block.end <= gap) {
        merged = {
          start: Math.min(block.start, merged.start),
          end: Math.max(block.end, merged.end),
          count: block.count + merged.count,
        };
      } else {
        rest.push(block);
      }
    }
    rest.push(merged);
    blocks = rest;
  }
  return blocks.sort((a, b) => a.start - b.start);
}

function rng(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

const iv = (start, end, extra = {}) => ({ start, end, ...extra });

test("edge cases", () => {
  assert.deepEqual(mergeIntervals([]), []);
  assert.deepEqual(mergeIntervals([iv(2, 5)]), [{ start: 2, end: 5, count: 1 }]);
  assert.deepEqual(mergeIntervals([iv(0, 1), iv(1, 2)]), [{ start: 0, end: 2, count: 2 }]);
  assert.deepEqual(mergeIntervals([iv(0, 1), iv(1.5, 2)]), [
    { start: 0, end: 1, count: 1 },
    { start: 1.5, end: 2, count: 1 },
  ]);
  assert.deepEqual(mergeIntervals([iv(10, 12), iv(0, 3), iv(5, 6)]), [
    { start: 0, end: 3, count: 1 },
    { start: 5, end: 6, count: 1 },
    { start: 10, end: 12, count: 1 },
  ]);
  assert.deepEqual(mergeIntervals([iv(3, 4), iv(3, 4), iv(3, 4)]), [{ start: 3, end: 4, count: 3 }]);
  assert.deepEqual(mergeIntervals([iv(0, 100), iv(10, 20), iv(30, 40)]), [{ start: 0, end: 100, count: 3 }]);
  assert.deepEqual(mergeIntervals([iv(5, 5), iv(5, 5), iv(6, 6)]), [
    { start: 5, end: 5, count: 2 },
    { start: 6, end: 6, count: 1 },
  ]);
  assert.deepEqual(mergeIntervals([iv(-10, -5), iv(-5, 0), iv(2, 3)]), [
    { start: -10, end: 0, count: 2 },
    { start: 2, end: 3, count: 1 },
  ]);
});

test("transitive merges through a bridging interval", () => {
  assert.deepEqual(mergeIntervals([iv(0, 2), iv(6, 8), iv(2, 6)]), [{ start: 0, end: 8, count: 3 }]);
  assert.deepEqual(mergeIntervals([iv(0, 1), iv(4, 5), iv(2, 3)], { gap: 1 }), [{ start: 0, end: 5, count: 3 }]);
  assert.deepEqual(mergeIntervals([iv(0, 1), iv(4, 5), iv(2, 3)], { gap: 0.5 }), [
    { start: 0, end: 1, count: 1 },
    { start: 2, end: 3, count: 1 },
    { start: 4, end: 5, count: 1 },
  ]);
});

test("returns new objects with only start, end and count, and leaves the input alone", () => {
  const input = [iv(4, 6, { room: "b" }), iv(1, 2, { room: "a" }), iv(5, 9, { room: "c" })];
  const snapshot = structuredClone(input);
  const result = mergeIntervals(input);
  assert.deepEqual(input, snapshot);
  assert.deepEqual(result, [
    { start: 1, end: 2, count: 1 },
    { start: 4, end: 9, count: 2 },
  ]);
  for (const block of result) assert.ok(!input.includes(block));
  const single = [iv(1, 2)];
  assert.notEqual(mergeIntervals(single)[0], single[0]);
});

test("validation", () => {
  assert.throws(() => mergeIntervals([iv(0, 1), iv(3, 2)]), (err) => err instanceof RangeError && /1/.test(err.message));
  assert.throws(() => mergeIntervals([iv(0, Number.NaN)]), RangeError);
  assert.throws(() => mergeIntervals([iv(0, Number.POSITIVE_INFINITY)]), RangeError);
  assert.throws(() => mergeIntervals([{ start: 0 }]), RangeError);
  assert.throws(() => mergeIntervals([iv(0, 1)], { gap: -1 }), RangeError);
  assert.throws(() => mergeIntervals([iv(0, 1)], { gap: Number.NaN }), RangeError);
});

test("matches the reference on random inputs", () => {
  const random = rng(42);
  for (let round = 0; round < 500; round++) {
    const length = Math.floor(random() * 40);
    const gap = Math.floor(random() * 4) * (random() < 0.3 ? 0.5 : 1);
    const input = Array.from({ length }, () => {
      const start = Math.floor(random() * 60) - 10;
      return iv(start, start + Math.floor(random() * 8));
    });
    assert.deepEqual(mergeIntervals(input, { gap }), reference(input, gap), `round ${round}`);
  }
});

test("totalCovered and freeSlots still agree", () => {
  assert.equal(totalCovered([iv(0, 10), iv(10, 12), iv(20, 21)]), 13);
  assert.deepEqual(freeSlots([iv(9, 10), iv(10, 11), iv(15, 18)], 8, 17), [
    { start: 8, end: 9 },
    { start: 11, end: 15 },
  ]);
});

const LIMIT_MS = 1500;

test("200,000 intervals", { timeout: 10_000 }, async () => {
  const moduleUrl = new URL("../src/intervals.js", import.meta.url).href;
  const code = `
    const { parentPort } = require("node:worker_threads");
    let seed = 7;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    const input = Array.from({ length: 200000 }, () => {
      const start = Math.floor(random() * 1e9);
      return { start, end: start + Math.floor(random() * 2000) };
    });
    import(${JSON.stringify(moduleUrl)}).then(({ mergeIntervals }) => {
      const started = performance.now();
      const blocks = mergeIntervals(input);
      parentPort.postMessage({ ms: performance.now() - started, blocks: blocks.length });
    });
  `;
  const worker = new Worker(code, { eval: true });
  const outcome = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve({ timedOut: true }), LIMIT_MS * 3);
    worker.once("message", (message) => {
      clearTimeout(timer);
      resolve(message);
    });
    worker.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  await worker.terminate();
  assert.ok(!outcome.timedOut, `did not finish within ${LIMIT_MS * 3} ms`);
  assert.ok(outcome.ms < LIMIT_MS, `took ${Math.round(outcome.ms)} ms (limit ${LIMIT_MS} ms)`);
  assert.equal(outcome.blocks, 163678);
});
