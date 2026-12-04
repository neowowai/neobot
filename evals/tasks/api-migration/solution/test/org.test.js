import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { seedDemoData } from "../src/fixtures.js";
import { managerChain } from "../src/org.js";
import { canApprove } from "../src/permissions.js";
import { displayName } from "../src/profile.js";

beforeEach(() => seedDemoData());

test("display name", async () => {
  assert.equal(await displayName("dave"), "Dave Kim <dave@example.com>");
});

test("manager chain goes up to the top", async () => {
  assert.deepEqual(await managerChain("erin"), ["Carol Diaz", "Bob Stone", "Alice Moreau"]);
});

test("a manager can approve their report", async () => {
  assert.equal(await canApprove("bob", "dave"), true);
});

test("a report cannot approve their manager", async () => {
  assert.equal(await canApprove("dave", "bob"), false);
});
