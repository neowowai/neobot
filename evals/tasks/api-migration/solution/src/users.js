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

function lookupUser(id) {
  return new Promise((resolve, reject) => {
    lookup("users", id, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

export async function getUser(id) {
  if (typeof id !== "string" || id.trim() === "") throw new ValidationError("user id must be a non-empty string");
  const row = await lookupUser(id);
  if (!row) throw new NotFoundError(`no user with id ${id}`);
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    managerId: row.managerId ?? null,
    teamId: row.teamId,
    role: row.role,
  };
}
