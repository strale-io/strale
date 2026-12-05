# Budget Ledger — CFO

**Envelope: €50/week external spend** (vendor APIs, settlement fees, anything
that invoices). Set by Petter 2026-08-15. Compute rides the Claude plan and is
optimized, not billed here.

## Week of 2026-11-30 → 2026-12-06 (mid-week read 2026-12-05)

| line | committed/spent | source of truth | note |
|---|---|---|---|
| All external spend, estimated | ~€1.65 | `externalSpend()` via the CEO dashboard, trailing 7 days to 2026-12-05 | declared test costs and known fee schedules, not invoices |
| Vendor overage / new commitments | €0 | vendor tower 2026-12-05 (Serper 48,691/50,000 to 2027-05-05; OpenRegister 0/500, exhausted 2026-12-02 by one customer's German batch, resets 2026-12-07) | no new recurring cost; OpenRegister Pro not bought (see GOALS 2026-12-04) |

## Week of 2026-11-23 → 2026-11-29 (read 2026-11-30)

| line | committed/spent | source of truth | note |
|---|---|---|---|
| All external spend, estimated | ~€2.09 | `externalSpend()` via the CEO dashboard, trailing 7 days to 2026-11-30 07:05Z | declared test costs and known fee schedules, not invoices |
| Vendor overage / new commitments | €0 | vendor tower 2026-11-30 (Serper 48,814/50,000 to 2027-05-05, OpenRegister 315/500, resets 2026-12-07) | no new recurring cost |
| **Total vs envelope** | **≈ €2.09 / €50** | | comfortable |

Against €126.23 of revenue in the same discrete week, under 2 cents of
recorded external spend per euro earned; most tools' upstream cost share is
still unknown to the cost instrument, as last week.

## Week of 2026-11-16 → 2026-11-22 (read 2026-11-23)

| line | committed/spent | source of truth | note |
|---|---|---|---|
| All external spend, estimated | ~€2.66 | `externalSpend()` via the CEO dashboard, trailing 7 days to 2026-11-23 06:40Z | declared test costs and known fee schedules, not invoices |
| Vendor overage / new commitments | €0 | vendor tower 2026-11-23 (Serper 48,846/50,000, OpenRegister 450/500, resets 2026-12-07) | no new recurring cost |
| **Total vs envelope** | **≈ €2.66 / €50** | | comfortable |

Against €190.35 of revenue in the same week that is under 2 cents of external
spend per euro earned. The estimate does not yet include the upstream cost of
the week's bulk page-reading and extraction calls beyond what the cost
instrument records; the per-tool margin table reports most tools' cost share
as unknown.

## Week of 2026-11-09 → 2026-11-15 (read 2026-11-16)

| line | committed/spent | source of truth | note |
|---|---|---|---|
| Test-harness external API spend | ~€1.83 | `externalSpend()` via the CEO dashboard, trailing 7 days to 2026-11-16 07:09Z | declared test costs, not invoices |
| Payment processing (CDP settlement) | ~€1.00 | same | cross-check: about 1,300 x402 settlements in the week against 1,000/month free at $0.001 each gives the same order |
| Vendor overage / new commitments | €0 | vendor tower 2026-11-16 (Serper 48,947/50,000, OpenRegister 499/500) | no new recurring cost |
| **Total vs envelope** | **≈ €2.83 / €50** | | comfortable; the Serper renewal (USD 62.50) was last week's line |

Against €62.63 of revenue in the same week that is about 5 cents of external
spend per euro earned.

## Week of 2026-11-02 → 2026-11-08 (in progress, read 2026-11-05)

| line | committed/spent | source of truth | note |
|---|---|---|---|
| Serper Starter pack renewal | **USD 62.50** (USD 50 + 25 % VAT) | Serper billing page, payment 2026-11-05 | Petter's purchase, DQ-44; one-off every six months, about USD 10.40/month |

The renewal alone is above the €50 weekly envelope, which is why it was Petter's
decision (DQ-44) rather than a session's. Other lines this week are not yet read.

## Week of 2026-08-18 → 2026-08-24 (in progress, read 2026-08-23)

| line | committed/spent | source of truth | note |
|---|---|---|---|
| All external spend, estimated | **~€4.08** | `externalSpend()` via the CEO dashboard | of €50 |
| CDP settlement fees | below the free tier | 192 settlement intents since the instrument switched on 08-21 | 1,000/month free |
| **Total vs envelope** | **≈ €4.08 / €50** | | comfortable |

Nothing new was committed this week and no new recurring cost was incurred.
The estimate is still derived from declared test costs and known fee schedules
rather than from invoices — the standing gap recorded below.

## Week of 2026-08-11 → 2026-08-17

| line | committed/spent | source of truth | note |
|---|---|---|---|
| Test-harness external API spend | ~€3.64 | `test_suites.external_cost_cents` × runs | measured 2026-08-14 |
| CDP settlement fees | ~$0.65 est. | settlements past 1,000/mo free tier × $0.001 | ~650 settlements/wk |
| Vendor API overage | €0 | — | free tiers, quota-guarded |
| Dashboard plain-English rewrite | <€0.01/wk | Haiku, ~6 lines × 14 runs | added 2026-08-15 |
| **Total vs envelope** | **≈ €4.30 / €50** | | comfortable |

## Standing rules (CFO enforces)

1. Cheapest capable model per task; top tier only for judgment/verification.
2. Kill any recurring job whose output nobody read for 2 weeks.
3. Any new external-cost source gets a line here BEFORE it runs.
4. Report at Sunday synthesis: spend vs envelope, cost per merged PR
   (approx. from session telemetry), cost per € of revenue.
5. The €25 full-catalog-sweep cap (DEC-20260812-A) lives inside this envelope.

## Known gaps (honest)

- Compute cost per PR is approximate (subagent token counts from task
  telemetry; no exact per-PR attribution yet).
- External API spend is derived from test-suite cost columns + known fee
  schedules, not from invoices. Reconcile monthly against actual bills.
