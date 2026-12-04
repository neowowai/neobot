import { runQuery as query } from "./db.js";

// Orders are read in pages of fifty.
export async function listOrders(userId, page = 0) {
  return query("SELECT * FROM orders WHERE user_id = $1 LIMIT 50 OFFSET $2", [userId, page * 50]);
}
