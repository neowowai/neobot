import { retry } from "./retry.js";

/** GET a JSON document, retrying network errors and unsuccessful responses. */
export function fetchJson(url, { fetch = globalThis.fetch, attempts = 3, delayMs = 200 } = {}) {
  return retry(
    async () => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
      return response.json();
    },
    { attempts, delayMs },
  );
}
