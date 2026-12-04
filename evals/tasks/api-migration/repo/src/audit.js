import { fetchUser, NotFoundError } from "./users.js";

export function describeAction({ actorId, verb, target }, callback) {
  fetchUser(actorId, (err, actor) => {
    if (err instanceof NotFoundError) return callback(null, `unknown user (${actorId}) ${verb} ${target}`);
    if (err) return callback(err);
    callback(null, `${actor.name} ${verb} ${target}`);
  });
}
