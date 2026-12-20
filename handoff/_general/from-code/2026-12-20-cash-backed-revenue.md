Intent: make the revenue reports count only money customers paid, now that the top-up bonus is live.

# Cash-backed revenue in the commercial metrics (2026-12-20)

Petter asked for this on 2026-12-20 ("yes, start on the revenue numbers fix"),
straight after the top-up bonus and auto top-up went live (PR #1136).

## The problem

`cashVsTrialBreakdown` counted every call by an account that had *ever*
topped up as real cash. With the bonus live, a customer who pays €500 gets
€575 of credit, and €575 of calls would have read as €575 of cash: up to 15%
overstated. Welcome and operator credit spent by a funded account was counted
the same way, and an account that topped up later had its earlier
trial-funded calls counted as cash too.

## The fix

`apps/api/src/lib/metrics/commercial.ts`:

- `credit_events` CTE: every credit-adding wallet entry per user, split into
  paid (`top_up`) and given (`top_up_bonus`, `trial_credit`,
  `operator_credit`, `bonus_reversal`).
- Each call's cash share is the paid share of the credit its wallet had
  received **by the time of the call** (`cashShare`, mirrored in SQL as
  `CALL_CASH_SQL`). x402 calls are cash in full; no top-up yet means 0.
- `cashVsTrialBreakdown`: real cash, concentration and unattributed cash are
  now cash cents; new `givenCreditSpentByFundedCents`; funding is decided at
  the call's time, so a mid-window top-up no longer turns earlier trial
  spend into cash; such an account counts once, as paying.
- `DiscreteWeek` gains `cashCents`; `cents` stays billed usage.
- `commercial-brief.ts` prints billed and cash per week and the credit spent
  by funded accounts; the daily business summary email says how much of a
  week was cash when the two differ.

Not changed: the GOALS milestones still read billed `cents`. Whether they
should read cash is Petter's call (recommendation in the PR).

## Verification

- `tsc --noEmit` clean in apps/api.
- The real queries ran against a throwaway local Postgres 17 with a
  constructed ledger (trial then €500 top-up with 15% bonus; trial-only
  account; disputed bonus reversed; x402 payer; failed call; internal
  account): billed 63,800, cash 55,827, given credit by funded accounts
  7,673, trial-only 300 with one trial-only account. All match hand
  calculation; the old query would have reported 63,650 as cash.
- Unit tests (vitest) run in CI only (local suite runs are blocked by the
  wow-core hook).
