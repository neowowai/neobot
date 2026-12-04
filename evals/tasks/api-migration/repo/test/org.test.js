import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { seedDemoData } from "../src/fixtures.js";
import { managerChain } from "../src/org.js";
import { canApprove } from "../src/permissions.js";
import { displayName } from "../src/profile.js";

beforeEach(() => seedDemoData());

test("display name", (t, done) => {
  displayName("dave", (err, name) => {
    assert.equal(err, null);
    assert.equal(name, "Dave Kim <dave@example.com>");
    done();
  });
});

test("manager chain goes up to the top", (t, done) => {
  managerChain("erin", (err, chain) => {
    assert.equal(err, null);
    assert.deepEqual(chain, ["Carol Diaz", "Bob Stone", "Alice Moreau"]);
    done();
  });
});

test("a manager can approve their report", (t, done) => {
  canApprove("bob", "dave", (err, allowed) => {
    assert.equal(err, null);
    assert.equal(allowed, true);
    done();
  });
});

test("a report cannot approve their manager", (t, done) => {
  canApprove("dave", "bob", (err, allowed) => {
    assert.equal(err, null);
    assert.equal(allowed, false);
    done();
  });
});
