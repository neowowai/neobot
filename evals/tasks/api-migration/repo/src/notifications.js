import { fetchUser, NotFoundError } from "./users.js";

export const outbox = [];

export function notifyUser(id, message, callback) {
  fetchUser(id, (err, user) => {
    if (err instanceof NotFoundError) return callback(null, { delivered: false, reason: "unknown user" });
    if (err) return callback(err);
    outbox.push({ to: user.email, message });
    callback(null, { delivered: true, to: user.email });
  });
}
