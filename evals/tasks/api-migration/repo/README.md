# people-service

User lookups for the internal tools: profiles, the management chain, approvals,
notifications, audit lines and the `GET /users/:id` handler.

Users live in `src/db.js`, a small in-memory store with a callback API; tests seed it
with `seedDemoData()` from `src/fixtures.js` and can simulate an outage with
`setOffline(true)`.

`fetchUser(id, callback)` in `src/users.js` loads one user. It fails with a
`ValidationError` for an empty id, a `NotFoundError` for an unknown id, and passes on a
`DatabaseError` from the store.

Run the tests with `npm test`.
