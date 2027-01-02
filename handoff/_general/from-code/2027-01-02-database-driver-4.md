# The database driver goes to version 4, so a lost connection cannot stop the API

**What was wrong.** When a database connection dropped inside a transaction and another query followed, `postgres` 3.4.8
threw "Cannot read properties of null (reading 'write')" from a timer. No code of ours can catch that, so the whole API
process stopped and every call in progress was lost. Found while building #1548.

**What was tried.** The newest versions of line 3 (3.4.9 and 3.4.12) stop in the same way. 4.4.0 survived 240 of 240
dropped connections (closed and reset, small and large queries) and worked again after each one.

**What changed.**
- `postgres` is 4.4.0, one copy for our code and for `drizzle-orm` (0.45.2, which names no version of its own).
- `src/db/lost-connection.integration.test.ts` drops the connection 40 times. On 3.4.8 it fails with the error above.
- `/v1/do` answers 400 when `capability_slug` is not text. Version 3 refused such a value in the database query and the
  caller happened to get a 400. Version 4 accepts a list, so the call went on and ended in a 500.

**To look at after the deploy.** `/health`, the startup migrations in the log, one free call and one paid call, and no new
kind of database error in the first hour. To go back: revert the PR. Nothing in the database changes.
