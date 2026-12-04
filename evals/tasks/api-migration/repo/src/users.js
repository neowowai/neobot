import { lookup } from "./db.js";

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
  }
}

export function fetchUser(id, callback) {
  if (typeof id !== "string" || id.trim() === "") {
    setImmediate(() => callback(new ValidationError("user id must be a non-empty string")));
    return;
  }
  lookup("users", id, (err, row) => {
    if (err) return callback(err);
    if (!row) return callback(new NotFoundError(`no user with id ${id}`));
    callback(null, {
      id: row.id,
      name: row.name,
      email: row.email,
      managerId: row.managerId ?? null,
      teamId: row.teamId,
      role: row.role,
    });
  });
}
