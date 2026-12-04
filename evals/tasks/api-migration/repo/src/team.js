import { fetchUser } from "./users.js";

export function teamEmails(ids, callback) {
  if (ids.length === 0) {
    setImmediate(() => callback(null, []));
    return;
  }
  const emails = new Array(ids.length);
  let pending = ids.length;
  let failed = false;
  ids.forEach((id, index) => {
    fetchUser(id, (err, user) => {
      if (failed) return;
      if (err) {
        failed = true;
        return callback(err);
      }
      emails[index] = user.email;
      pending -= 1;
      if (pending === 0) callback(null, emails);
    });
  });
}
