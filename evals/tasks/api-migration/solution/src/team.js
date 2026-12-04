import { getUser } from "./users.js";

export async function teamEmails(ids) {
  const users = await Promise.all(ids.map((id) => getUser(id)));
  return users.map((user) => user.email);
}
