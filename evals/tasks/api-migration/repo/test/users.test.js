import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { DatabaseError, setOffline } from "../src/db.js";
import { seedDemoData } from "../src/fixtures.js";
import { fetchUser, NotFoundError, ValidationError } from "../src/users.js";

beforeEach(() => {
  seedDemoData();
  setOffline(false);
});

test("loads a user", (t, done) => {
  fetchUser("carol", (err, user) => {
    assert.equal(err, null);
    assert.deepEqual(user, {
      id: "carol",
      name: "Carol Diaz",
      email: "carol@example.com",
      managerId: "bob",
      teamId: "eng",
      role: "engineer",
    });
    done();
  });
});

test("unknown id", (t, done) => {
  fetchUser("nobody", (err) => {
    assert.ok(err instanceof NotFoundError);
    done();
  });
});

test("empty id", (t, done) => {
  fetchUser("  ", (err) => {
    assert.ok(err instanceof ValidationError);
    done();
  });
});

test("database outage", (t, done) => {
  setOffline(true);
  fetchUser("carol", (err) => {
    setOffline(false);
    assert.ok(err instanceof DatabaseError);
    done();
  });
});
