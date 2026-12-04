import { runQueryLater } from "./db.js";

// runQuery used to be called here directly; the nightly job now goes through runQueryLater.
export function scheduleCleanup() {
  console.log("cleanup scheduled (not via runQuery)");
  return runQueryLater("DELETE FROM sessions WHERE expired", [], 60_000);
}
