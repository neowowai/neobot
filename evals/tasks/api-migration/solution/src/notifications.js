import { getUser, NotFoundError } from "./users.js";

export const outbox = [];

export async function notifyUser(id, message) {
  let user;
  try {
    user = await getUser(id);
  } catch (err) {
    if (err instanceof NotFoundError) return { delivered: false, reason: "unknown user" };
    throw err;
  }
  outbox.push({ to: user.email, message });
  return { delivered: true, to: user.email };
}
