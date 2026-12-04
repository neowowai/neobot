import { getUser } from "./users.js";

export async function displayName(id) {
  const user = await getUser(id);
  return `${user.name} <${user.email}>`;
}
