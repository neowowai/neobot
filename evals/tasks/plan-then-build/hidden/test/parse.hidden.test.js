import assert from "node:assert/strict";
import { test } from "node:test";
import { formatDuration, parseDuration } from "../src/duration.js";

test("parses what formatDuration writes", () => {
  assert.equal(parseDuration("1h 30m"), 5_400_000);
  assert.equal(parseDuration("45s"), 45_000);
  assert.equal(parseDuration("2d 4h 5s"), 187_205_000);
  assert.equal(parseDuration("0s"), 0);
  for (const ms of [1000, 61_000, 3_600_000, 90_061_000]) assert.equal(parseDuration(formatDuration(ms)), ms);
});

test("throws a RangeError for anything else", () => {
  for (const bad of ["", " ", "1h  30m", "30m 1h", "1h 1h", "-1h", "1.5h", "1w", "h", "1h 30", " 1h", "1h ", "1H"]) {
    assert.throws(() => parseDuration(bad), RangeError, JSON.stringify(bad));
  }
});
