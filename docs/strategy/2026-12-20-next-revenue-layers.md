# Next revenue layers, and milestones in cash (2026-12-20)

Status: **decided 2026-12-20.** Petter answered in session: "1) go with your rec 2) yes".

## Decisions

- **DEC-20261220-A: milestones count cash.** The GOALS.md rungs read the
  week's cash revenue, not billed usage. Since the top-up bonus went live
  (PR #1136), a customer who pays €500 can spend €575; counting the extra
  €75 toward a rung would let our own bonus lift us over it. Cash is x402 in
  full plus the part of each wallet call paid for by a top-up at the time
  (PR #1137). Billed usage is still reported beside it.
- **DEC-20261220-B: next layers, in order.**
  1. **Fix failed paid calls.** In mid-December 11–17% of attempts at paid
     tools failed (264 failed vs 1,712 completed on 14 Dec; 161 vs 780 on
     18 Dec; 57 vs 467 on 19 Dec). Each is a sale that did not happen. Fix
     the causes that are ours; label the rest honestly.
  2. **Paid recurring monitors.** The buyers' top tools are web tools:
     uptime-check, page-speed-test, google-search, serp-analyze,
     whois-lookup, tech-stack-detect, accessibility-audit. A monitor runs one
     of them on a schedule and reports changes, billed per run from the
     wallet or x402, with a spending cap per monitor. Rough size: an hourly
     uptime check at €0.02 is about €3.40 a week; a monitor mixing a few
     tools is about €40 a week, so 50 such monitors is about €2,000 a week.
     These figures depend on prices and schedules buyers actually choose.
  3. **Website bundles**, such as a site audit for about €0.50, inside the
     €0.02–€1.00 band.

  Kept: the current channels, measured weekly. Company data stays the
  flagship but waits for a buyer. (Amended 2026-12-23 by DEC-20261223-A: a new
  tool that meets its conditions no longer waits. See
  `2026-12-23-new-tools-standing-approval.md`.)

## What the data said (week of 14–19 December)

- Revenue Monday to Saturday about €190, against €140 for the whole week
  before and €115 the week before that.
- x402 was half or more of daily revenue (€34.81 of €46.05 on 14 Dec,
  €20.41 of €39.40 on 18 Dec, €10.44 of €20.08 on 19 Dec). The 2026-12-19
  plan had x402 at maintenance cost; that no longer fits.
- No customer-facing monitor exists yet; only the internal health monitor.

Source: the daily business summary emails of 14–19 December (read-only).
