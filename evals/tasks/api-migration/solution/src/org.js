import { getUser } from "./users.js";

export async function managerChain(id) {
  const names = [];
  const seen = new Set();
  let currentId = id;
  for (;;) {
    if (seen.has(currentId)) throw new Error(`management cycle at ${currentId}`);
    seen.add(currentId);
    const user = await getUser(currentId);
    if (currentId !== id) names.push(user.name);
    if (user.managerId === null) return names;
    currentId = user.managerId;
  }
}
