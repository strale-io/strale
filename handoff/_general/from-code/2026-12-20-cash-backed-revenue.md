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

- `cashShareSegments` follows each wallet's two pools of remaining credit:
  paid (`top_up`) and given (`top_up_bonus`, `trial_credit`,
  `operator_credit`; `bonus_reversal` takes given credit back). Spending,
  refunds and forfeits shrink or grow both pools in proportion, so they do
  not change the mix; only a credit event does. A wallet call counts as cash
  for the paid share in force at the call's time (`segmentAt`). x402 calls
  are cash in full. A call before the wallet's first top-up is trial-funded.
- `cashedCalls(from, to)` runs three plain grouped queries (non-wallet calls,
  wallet calls by time, and the ledger of the wallets that called, with the
  debits between two credit events collapsed into one row) and works out
  the shares in TypeScript.
- `cashVsTrialBreakdown`: real cash, concentration and unattributed cash are
  in cash cents; new `givenCreditSpentByFundedCents`; cash is merged per
  payer, so an account that paid by x402 and from its wallet is one payer,
  and an account that topped up mid-window counts once, as paying.
- `DiscreteWeek` gains `cashCents`; `cents` stays billed usage.
- `commercial-brief.ts` prints billed and cash per week and the credit spent
  by funded accounts; the daily business summary email says how much of a
  week was cash when the two differ.

Settled in this PR: Petter decided on 2026-12-20 that the GOALS milestones
count cash (DEC-20261220-A). The daily email and the commercial brief both
read their week-to-week trend on cash.

## Review round 1 (FAIL) and what changed

A fresh read-only Claude agent reviewed the first version (lifetime paid
credit ÷ lifetime credit, in one SQL CTE):

- F1 (high): welcome credit already spent still diluted later top-ups (€2
  welcome spent, then €10 topped up and spent read as €8.33 cash, not €10).
  Fixed by the pool model above.
- F2 (medium): the correlated CTE took 14.4 s on 20,000 calls against the
  30 s statement timeout, inside the daily summary's `Promise.all`. Fixed:
  the same 20,000-call test now takes under a second end to end.
- F3 (low, existed before): an x402 call carrying a user id was counted as
  a second payer. Fixed by merging cash per payer.
- F4 (low, existed before, not fixed): a top-up later charged back by the
  card holder still counts as cash. Known limit; the dispute handler takes
  the bonus back but not the paid part, by Petter's decision of 2026-12-20.

## Review round 2 (FAIL) and what changed

- H1: three older `summarizeCashVsTrial` tests passed rows without
  `cashCents` and would have produced NaN in CI. Fixed: rows carry it.
- M1: a dispute's bonus reversal left cash in the model that the wallet no
  longer held, lifting later shares. Fixed: the reversal comes off given
  credit first, then cash, so the model total follows the wallet balance;
  the test now uses a realistic dispute (reversal no larger than the
  balance).
- M2: the email's week-to-week comparison now reads cash, like the goals
  (DEC-20261220-A), and shows billed beside it when they differ. The daily
  subject line stays "revenue from completed calls" (billed), as labelled.
- L1: a funded wallet that only spent given credit no longer counts as a
  cash payer. L2: the mocked tests now include a bonus share and a
  `discreteWeeks` cash test. L3: the reserve-to-capture timing gap is
  documented on `cashedCalls`. L4: no change needed. L5: known limit above.
  L6 (index on `wallet_transactions(wallet_id, created_at)`): not needed at
  today's size.

## Review round 3 (FAIL, narrow) and what changed

- M1: the email test now has billed rising (€20 to €30) while cash falls
  (€20 to €8.70), so reverting the email to billed growth fails it.
- M2: the commercial brief's trend and trajectory text now read cash too,
  so the email and the brief cannot disagree, and its trajectory sentence
  says "Cash revenue" (follow-up from the confirmation review); this file's note on GOALS was
  stale and now cites DEC-20261220-A.
- L1: the x402 and Stripe-funded payer counts only count actors that paid
  cash that way, so they stay parts of the payer count.
- L4: the email names all given credit (bonus, welcome or operator) and says
  "in cash" for the prior week. L5: cause classes that tie sort by name.
- Not changed: L2 (the new query sharing the email's transaction; small
  risk, retried hourly) and L3 (grouping on full error text; fine at today's
  volume, and the classifier needs the text).

## Verification

- `tsc --noEmit` clean in apps/api. Test files are outside that tsconfig and
  vitest does not type-check, so the changed test files were type-checked
  once with a temporary tsconfig (clean).
- The real queries ran against a throwaway local Postgres 17 with a
  constructed ledger: a trial account that later topped up €500 with the 15%
  bonus; a trial-only account; a disputed bonus reversed; the reviewer's F1
  case; an x402 payer; a failed call; an internal account. Billed 64,800,
  cash 56,957, given credit spent by funded accounts 7,543, trial-only 300
  from one account, four paying payers; the F1 account reads €10.00 cash.
  All match hand calculation.
- Speed: 200 extra wallets with 20,000 calls and 20,000 ledger debits; both
  functions together ran in 0.8 s including process start.
- Unit tests (vitest) run in CI only (local suite runs are blocked by the
  wow-core hook).

## Added: why paid calls fail (DEC-20261220-B step 1, measurement first)

Petter decided on 2026-12-20 (DEC-20261220-B) to fix failed paid calls
first. Request logs cannot say why a call failed (most calls arrive over MCP,
which answers 200 either way), and this session has no production database
access. So the daily business summary email gains a "Failed attempts at
priced tools, last 7 days" section: failed of all attempts, counts by cause
(`classifyTransactionFailure`), and the eight tools with the most failures
with each one's main cause. Only tool slugs and cause classes leave the
collector; the error text, which can quote the caller's input, does not.
The query was checked on a throwaway Postgres. Next: read the first email
after deploy and fix the causes that are ours.
