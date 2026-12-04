import * as db from "../db.js";

export async function monthly(month) {
  const totals = await db.runQuery("SELECT sum(total) FROM orders WHERE month = $1", [month]);
  return totals[0];
}
