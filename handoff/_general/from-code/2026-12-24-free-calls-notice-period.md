Intent: have a notice period ready for the monthly limit on free calls, in case Petter says yes to it.

**Not decided.** Section 11 of the Terms promises an email 30 days before a material price change. The proposal in front of Petter: accounts created before the limit goes live keep free calls without a count or a charge until 1 February 2027, and newer accounts have the limit at once. This branch, `claude/free-calls-notice-period`, is that proposal. It is stacked on `claude/free-calls-per-account` (PR 1333) and has no pull request. Merge it only on his yes. On a no, delete the branch.

**If he says yes:**
1. Set `LIMIT_LIVE_AT` in `apps/api/src/lib/free-calls-notice-period.ts` to a moment after the deploy, and change the same date in `docs/api-quickstart.md` and in the test that checks the sentence. If it is earlier than the deploy, accounts made in between get the limit without notice.
2. Release it together with PR 1333. Released later, the limit would hold for earlier accounts in between.
3. Record a new decision for the notice period. It changes when DEC-20261224-A starts for earlier accounts; that entry itself is not rewritten.
4. The email to earlier accounts must be sent by 2 January 2027 to give 30 days before 1 February. It is drafted for Petter, who sends it. Sent later, move `EARLIER_ACCOUNTS_LIMITED_FROM` by the same number of days.

**What an earlier account sees until then:** `free_calls` in answers and in `GET /v1/wallet/balance` has `limit_starts_at` and `note` in place of a count.

**After 1 February 2027:** the exception has ended by itself. To remove it, delete `free-calls-notice-period.ts` and each line that then stops compiling, and the sentence in `docs/api-quickstart.md`.

Receipts: `archive/receipts/2026-12-24-test-run-free-calls-notice-period-{fail-before,pass-after}.json` (before: the routes of PR 1333 as they are).
