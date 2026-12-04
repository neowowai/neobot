const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function retry(fn, { attempts = 3, delayMs = 100 } = {}) {
  let error;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      error = err;
    }
    if (attempt < attempts) await sleep(delayMs);
  }
  throw error;
}
