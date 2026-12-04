import { connect } from "./pool.js";

/**
 * Runs one query on a pooled connection. It sets statement_timeout first: without it a report
 * that never finishes keeps its connection, and once the pool's ten are all held that way every
 * request waits.
 */
export async function runQuery(sql, params = []) {
  const conn = await connect();
  try {
    await conn.query("SET statement_timeout = 5000");
    return await conn.query(sql, params);
  } finally {
    conn.release();
  }
}

export async function runQueryLater(sql, params = [], ms = 1000) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return runQuery(sql, params);
}
