import { seed } from "./db.js";

export const DEMO_USERS = [
  { id: "alice", name: "Alice Moreau", email: "alice@example.com", managerId: null, teamId: "exec", role: "admin" },
  { id: "bob", name: "Bob Stone", email: "bob@example.com", managerId: "alice", teamId: "eng", role: "manager" },
  { id: "carol", name: "Carol Diaz", email: "carol@example.com", managerId: "bob", teamId: "eng", role: "engineer" },
  { id: "dave", name: "Dave Kim", email: "dave@example.com", managerId: "bob", teamId: "eng", role: "engineer" },
  { id: "erin", name: "Erin Walsh", email: "erin@example.com", managerId: "carol", teamId: "eng", role: "engineer" },
  { id: "frank", name: "Frank Ode", email: "frank@example.com", managerId: "zoe", teamId: "ops", role: "engineer" },
];

export function seedDemoData() {
  seed("users", DEMO_USERS);
}
