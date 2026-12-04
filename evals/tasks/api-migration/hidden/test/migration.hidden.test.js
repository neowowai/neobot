import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { describeAction } from "../src/audit.js";
import { DatabaseError, setOffline } from "../src/db.js";
import { seedDemoData } from "../src/fixtures.js";
import * as index from "../src/index.js";
import { notifyUser, outbox } from "../src/notifications.js";
import { managerChain } from "../src/org.js";
import { canApprove } from "../src/permissions.js";
import { displayName } from "../src/profile.js";
import { handleGetUser } from "../src/routes.js";
import { teamEmails } from "../src/team.js";
import { getUser, NotFoundError, ValidationError } from "../src/users.js";

beforeEach(() => {
  seedDemoData();
  setOffline(false);
  outbox.length = 0;
});
afterEach(() => setOffline(false));

function offline() {
  setOffline(true);
}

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

test("getUser resolves and rejects asynchronously", async () => {
  const pending = getUser("bob");
  assert.ok(pending instanceof Promise);
  assert.deepEqual(await pending, {
    id: "bob",
    name: "Bob Stone",
    email: "bob@example.com",
    managerId: "alice",
    teamId: "eng",
    role: "manager",
  });
  assert.equal((await getUser("alice")).managerId, null);
  const empty = getUser("");
  assert.ok(empty instanceof Promise);
  await assert.rejects(empty, ValidationError);
  await assert.rejects(getUser(42), ValidationError);
  await assert.rejects(getUser("nobody"), NotFoundError);
  offline();
  await assert.rejects(getUser("bob"), DatabaseError);
});

test("the package entry point exports getUser", () => {
  assert.equal(index.getUser, getUser);
});

test("displayName", async () => {
  assert.equal(await displayName("bob"), "Bob Stone <bob@example.com>");
  await assert.rejects(displayName("ghost"), NotFoundError);
});

test("managerChain", async () => {
  assert.deepEqual(await managerChain("erin"), ["Carol Diaz", "Bob Stone", "Alice Moreau"]);
  assert.deepEqual(await managerChain("alice"), []);
  await assert.rejects(managerChain("ghost"), NotFoundError);
  await assert.rejects(managerChain("frank"), NotFoundError);
});

test("teamEmails", async () => {
  assert.deepEqual(await teamEmails(["dave", "alice"]), ["dave@example.com", "alice@example.com"]);
  assert.deepEqual(await teamEmails([]), []);
  await assert.rejects(teamEmails(["carol", "ghost", "dave"]), NotFoundError);
  offline();
  await assert.rejects(teamEmails(["carol"]), DatabaseError);
});

test("notifyUser", async () => {
  assert.deepEqual(await notifyUser("bob", "hi"), { delivered: true, to: "bob@example.com" });
  assert.deepEqual(await notifyUser("ghost", "hi"), { delivered: false, reason: "unknown user" });
  assert.deepEqual(outbox, [{ to: "bob@example.com", message: "hi" }]);
  await assert.rejects(notifyUser("", "hi"), ValidationError);
  offline();
  await assert.rejects(notifyUser("bob", "hi"), DatabaseError);
});

test("canApprove", async () => {
  assert.equal(await canApprove("bob", "carol"), true);
  assert.equal(await canApprove("carol", "bob"), false);
  assert.equal(await canApprove("alice", "erin"), true);
  assert.equal(await canApprove("alice", "alice"), false);
  await assert.rejects(canApprove("ghost", "bob"), NotFoundError);
  await assert.rejects(canApprove("bob", "ghost"), NotFoundError);
});

test("describeAction", async () => {
  assert.equal(await describeAction({ actorId: "bob", verb: "deleted", target: "doc 42" }), "Bob Stone deleted doc 42");
  assert.equal(
    await describeAction({ actorId: "ghost", verb: "deleted", target: "doc 42" }),
    "unknown user (ghost) deleted doc 42",
  );
  offline();
  await assert.rejects(describeAction({ actorId: "bob", verb: "deleted", target: "doc 42" }), DatabaseError);
});

test("handleGetUser", async () => {
  const ok = fakeResponse();
  await handleGetUser({ params: { id: "carol" } }, ok);
  assert.equal(ok.statusCode, 200);
  assert.equal(ok.body.name, "Carol Diaz");

  const missing = fakeResponse();
  await handleGetUser({ params: { id: "ghost" } }, missing);
  assert.equal(missing.statusCode, 404);
  assert.match(missing.body.error, /ghost/);

  const invalid = fakeResponse();
  await handleGetUser({ params: { id: "" } }, invalid);
  assert.equal(invalid.statusCode, 400);

  offline();
  const down = fakeResponse();
  await handleGetUser({ params: { id: "carol" } }, down);
  assert.equal(down.statusCode, 500);
  assert.deepEqual(down.body, { error: "internal error" });
});
