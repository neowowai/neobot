import { runQuery } from "./db.js";

export async function findUser(id) {
  const rows = await runQuery("SELECT * FROM users WHERE id = $1", [id]);
  return rows[0] ?? null;
}
