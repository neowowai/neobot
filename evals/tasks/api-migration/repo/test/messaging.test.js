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

test("team emails keep the order of the ids", (t, done) => {
  teamEmails(["erin", "bob", "carol"], (err, emails) => {
    assert.equal(err, null);
    assert.deepEqual(emails, ["erin@example.com", "bob@example.com", "carol@example.com"]);
    done();
  });
});

test("notifies a known user", (t, done) => {
  notifyUser("carol", "standup moved", (err, result) => {
    assert.equal(err, null);
    assert.deepEqual(result, { delivered: true, to: "carol@example.com" });
    assert.deepEqual(outbox, [{ to: "carol@example.com", message: "standup moved" }]);
    done();
  });
});

test("unknown users are reported, not thrown", (t, done) => {
  notifyUser("ghost", "hello", (err, result) => {
    assert.equal(err, null);
    assert.deepEqual(result, { delivered: false, reason: "unknown user" });
    assert.equal(outbox.length, 0);
    done();
  });
});

test("audit line", (t, done) => {
  describeAction({ actorId: "alice", verb: "archived", target: "project Atlas" }, (err, line) => {
    assert.equal(err, null);
    assert.equal(line, "Alice Moreau archived project Atlas");
    done();
  });
});
