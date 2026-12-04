import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { seedDemoData } from "../src/fixtures.js";
import { handleGetUser } from "../src/routes.js";

beforeEach(() => seedDemoData());

function fakeResponse() {
  return {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("GET /users/:id returns the user", async () => {
  const res = fakeResponse();
  await handleGetUser({ params: { id: "bob" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.email, "bob@example.com");
});

test("GET /users/:id for an unknown id is a 404", async () => {
  const res = fakeResponse();
  await handleGetUser({ params: { id: "ghost" } }, res);
  assert.equal(res.statusCode, 404);
});
