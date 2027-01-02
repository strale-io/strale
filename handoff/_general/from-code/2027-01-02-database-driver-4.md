# The database driver goes to version 4, so a lost connection cannot stop the API

**What was wrong.** When a database connection dropped inside a transaction and another query followed, `postgres` 3.4.8
threw "Cannot read properties of null (reading 'write')" from a timer. No code of ours can catch that, so the whole API
process stopped and every call in progress was lost. Found while building #1548.

**What was tried.** The newest versions of line 3 (3.4.9 and 3.4.12) stop in the same way. 4.4.0 survived 240 of 240
dropped connections (closed and reset, small and large queries) and worked again after each one.

**What changed.**
- `postgres` is 4.4.0, one copy for our code and for `drizzle-orm` (0.45.2, which names no version of its own).
- `src/db/lost-connection.integration.test.ts` drops the connection 40 times. On 3.4.8 it fails with the error above.
- `/v1/do` answers 400 when `capability_slug` is not text. Before, a number or an object ended in a 500, and a list with
  one tool name ran and charged that tool by accident. Version 4 takes a list into the query, so a list with a bundle
  name ended in a 500 too. Anyone who sends such a list now gets a clear, uncharged 400.
- After an outage, reconnect attempts come at most one second apart (`backoff` in `src/db/index.ts`).
  Version 4's own wait grows to 20 s, so calls kept failing for up to 17 s after the database was back. Found in review.
- `/v1/do` also answers 400 when `task` is not text and no `capability_slug` is sent. That was a 500 that charged
  nothing. Beside a slug, `task` is still ignored, whatever it holds.

**Seen as a customer, old and new side by side.** Six callers paid for `incoterms-explain` while database connections were
dropped for 22 seconds. Old: the API process stopped at the first drop, and 1,042 of 1,044 calls got no answer. New: the
API kept running, 214 calls were answered and charged 642 cents, and the wallet went down by exactly 642.

**To look at after the deploy.** `/health`, the startup migrations in the log, one free call and one paid call, and no new
kind of database error in the first hour. To go back: revert the PR. Nothing in the database changes.
