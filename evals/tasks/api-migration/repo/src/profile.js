import { fetchUser } from "./users.js";

export function displayName(id, callback) {
  fetchUser(id, (err, user) => {
    if (err) return callback(err);
    callback(null, `${user.name} <${user.email}>`);
  });
}
