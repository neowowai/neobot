import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { describeAction } from "../src/audit.js";
import { seedDemoData } from "../src/fixtures.js";
import { notifyUser, outbox } from "../src/notifications.js";
import { teamEmails } from "../src/team.js";

beforeEach(() => {
  seedDemoData();
  outbox.length = 0;
});

test("team emails keep the order of the ids", async () => {
  assert.deepEqual(await teamEmails(["erin", "bob", "carol"]), [
    "erin@example.com",
    "bob@example.com",
    "carol@example.com",
  ]);
});

test("notifies a known user", async () => {
  assert.deepEqual(await notifyUser("carol", "standup moved"), { delivered: true, to: "carol@example.com" });
  assert.deepEqual(outbox, [{ to: "carol@example.com", message: "standup moved" }]);
});

test("unknown users are reported, not thrown", async () => {
  assert.deepEqual(await notifyUser("ghost", "hello"), { delivered: false, reason: "unknown user" });
  assert.equal(outbox.length, 0);
});

test("audit line", async () => {
  assert.equal(
    await describeAction({ actorId: "alice", verb: "archived", target: "project Atlas" }),
    "Alice Moreau archived project Atlas",
  );
});
