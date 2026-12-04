import { retry } from "./retry.js";

/** Open a database connection, retrying while the server starts up. */
export function connectWithRetry(connect, { attempts = 5, delayMs = 500 } = {}) {
  return retry(() => connect(), { attempts, delayMs });
}
