import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchJson } from "../src/http.js";

test("fetchJson retries a failed response", async () => {
  const responses = [
    { ok: false, status: 503, json: async () => ({}) },
    { ok: true, status: 200, json: async () => ({ hello: "world" }) },
  ];
  const fetch = async () => responses.shift();
  assert.deepEqual(await fetchJson("https://example.test/a", { fetch, delayMs: 1 }), { hello: "world" });
});
