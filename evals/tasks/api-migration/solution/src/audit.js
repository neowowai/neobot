import { getUser, NotFoundError } from "./users.js";

export async function describeAction({ actorId, verb, target }) {
  try {
    const actor = await getUser(actorId);
    return `${actor.name} ${verb} ${target}`;
  } catch (err) {
    if (err instanceof NotFoundError) return `unknown user (${actorId}) ${verb} ${target}`;
    throw err;
  }
}
