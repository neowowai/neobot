import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { DatabaseError, setOffline } from "../src/db.js";
import { seedDemoData } from "../src/fixtures.js";
import { getUser, NotFoundError, ValidationError } from "../src/users.js";

beforeEach(() => {
  seedDemoData();
  setOffline(false);
});

test("loads a user", async () => {
  assert.deepEqual(await getUser("carol"), {
    id: "carol",
    name: "Carol Diaz",
    email: "carol@example.com",
    managerId: "bob",
    teamId: "eng",
    role: "engineer",
  });
});

test("unknown id", async () => {
  await assert.rejects(getUser("nobody"), NotFoundError);
});

test("empty id", async () => {
  await assert.rejects(getUser("  "), ValidationError);
});

test("database outage", async () => {
  setOffline(true);
  try {
    await assert.rejects(getUser("carol"), DatabaseError);
  } finally {
    setOffline(false);
  }
});
