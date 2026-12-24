Intent: have a notice period ready for the monthly limit on free calls, in case Petter says yes to it.

**Not decided.** Section 11 of the Terms promises an email 30 days before a material price change. The proposal in front of Petter: accounts created before the limit goes live keep free calls without a count or a charge until 1 February 2027, and newer accounts have the limit at once. This branch, `claude/free-calls-notice-period` (PR 1341, draft), is that proposal, stacked on `claude/free-calls-per-account` (PR 1333). Merge it only on his yes. On a no, close it and delete the branch.

**If he says yes, in this order:**
1. Just before merging, set `LIMIT_LIVE_AT` in `apps/api/src/lib/free-calls-notice-period.ts` to a midnight UTC after the deploy, with margin. The date in the file now is a placeholder. The copies in `docs/api-quickstart.md`, `docs/claude-connector.md`, `README.md` and `account-free-calls.pglite.test.ts` change with it; the tests fail until they do.
2. Merge this branch into PR 1333's branch, then merge PR 1333. There is one deploy, and PR 1333 never reaches main alone.
3. After the deploy, count the accounts created between `LIMIT_LIVE_AT` and the deploy. It must be 0. If it is not, those accounts got the limit without notice: move `LIMIT_LIVE_AT` later at once.
4. Record a new decision for the notice period. It changes when DEC-20261224-A starts for earlier accounts; that entry itself is not rewritten.
5. The email to earlier accounts must go out by 1 January 2027 (UTC), 30 full days before 1 February 00:00 UTC. Its text is prepared outside the repo. Draw the recipient list after `LIMIT_LIVE_AT` has passed, or late sign-ups are missed. If it goes out later, move `EARLIER_ACCOUNTS_LIMITED_FROM` to a midnight UTC at least 30 full days after it, before 1 February.

**What an earlier account sees until then:** `free_calls` in answers and in `GET /v1/wallet/balance` has `limit_starts_at` and `note` in place of a count, and the two wallet emails say when the limit starts. An account whose creation date cannot be read counts as an earlier one, and that is logged (`free-calls-account-without-creation-date`).

**After 1 February 2027:** the exception has ended by itself. To remove it, delete `free-calls-notice-period.ts` and edit every place that used it. The type checkers and the website build report the imports. They do not report what depended on them:
- `apps/api/src/lib/account-free-calls.ts`: `FreeCallsNotice` and `freeCallsNotice()`; once these are gone the type checker reports the next three.
- `apps/api/src/lib/do/dispatch.ts`: the `notice` option, the two `: notice ? { free_calls: notice }` branches, the argument to both wallet emails, and `createdAt` on the user type.
- `apps/api/src/routes/do.ts`: `notice`, `!notice &&` in `meteredFree`, the dry run's `calls || notice`, and the argument to the dispatcher.
- `apps/api/src/routes/wallet.ts`: `freeCallsNotice(user) ??`.
- `apps/api/src/openapi.ts`, `freeCallsSchema`: the second sentence of the description, `limit_starts_at` and `note`, and `required`, which goes back to `monthly_limit`, `used`, `remaining` and `resets_at`.
- `apps/api/src/lib/conversion-emails.ts`: the `notice` parameter and the `free` text of both emails; and `conversion-emails.test.ts`.
- `apps/api/src/routes/mcp-server-card.ts` and `agent-surfaces.test.ts`: `account_limit_note`.
- `apps/web/src/lib/machine-readable.ts`: "For an account created before that limit started…". It has no date, because that file carries none.
- `{{fact:free_calls_notice}}` in `apps/web/src/lib/guides.ts` and in the guide `free-apis-for-ai-agents.md`.
- The two tests on a missing creation date, in `primary-key-boundary.test.ts` and `do.core.test.ts`.
- The sentence in `docs/api-quickstart.md`, `docs/claude-connector.md` and `README.md`; `free-calls-notice-period.docs.test.ts` and its line in `apps/api/vitest.config.ts`; and the notice tests in `account-free-calls.pglite.test.ts` and `do.account-free-calls.integration.test.ts`.

Receipts: `archive/receipts/2026-12-24-test-run-free-calls-notice-period-{fail-before,pass-after}.json` (before: the routes of PR 1333 as they are).
