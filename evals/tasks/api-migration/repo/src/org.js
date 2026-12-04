import { fetchUser } from "./users.js";

export function managerChain(id, callback) {
  const names = [];
  const seen = new Set();
  const step = (currentId) => {
    if (seen.has(currentId)) return callback(new Error(`management cycle at ${currentId}`));
    seen.add(currentId);
    fetchUser(currentId, (err, user) => {
      if (err) return callback(err);
      if (currentId !== id) names.push(user.name);
      if (user.managerId === null) return callback(null, names);
      step(user.managerId);
    });
  };
  step(id);
}
