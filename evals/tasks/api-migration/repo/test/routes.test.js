import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { seedDemoData } from "../src/fixtures.js";
import { handleGetUser } from "../src/routes.js";

beforeEach(() => seedDemoData());

function fakeResponse(onDone) {
  return {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      onDone(this);
      return this;
    },
  };
}

test("GET /users/:id returns the user", (t, done) => {
  handleGetUser(
    { params: { id: "bob" } },
    fakeResponse((res) => {
      assert.equal(res.statusCode, 200);
      assert.equal(res.body.email, "bob@example.com");
      done();
    }),
  );
});

test("GET /users/:id for an unknown id is a 404", (t, done) => {
  handleGetUser(
    { params: { id: "ghost" } },
    fakeResponse((res) => {
      assert.equal(res.statusCode, 404);
      done();
    }),
  );
});
