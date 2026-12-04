# retry-kit

`retry(fn, { attempts, delayMs })` calls `fn` until it succeeds.

- `fn` is called with the attempt number, starting at 1. It may return a value or a
  promise, or throw.
- `attempts` is the total number of calls, including the first (default 3). `fn` is
  never called more than `attempts` times.
- Between two attempts, `retry` waits `delayMs` milliseconds (default 100). It does not
  wait before the first attempt or after the last one.
- `retry` resolves with the first successful result. If every attempt fails, it rejects
  with the error from the last attempt.

`fetchJson` (src/http.js) and `connectWithRetry` (src/db.js) are built on it.
