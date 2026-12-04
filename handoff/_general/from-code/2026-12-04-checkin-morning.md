Intent: run the daily operating session under DAILY-RUN.md (scheduled "morning" task, Friday 2026-12-04, late morning Swedish time; no run on 12-02 or 12-03): measure, sweep inbox, health and stale work, follow up 12-01's items, investigate what the measurements exposed, and record it.

# 2026-12-04 operating session

Proactivity level 5. Batch worktree `strale-wt-checkin-1204` on `chore/checkin-2026-12-04` from `origin/main` 134a0487 (= production `/health` commit 134a0487c5e0, so #1113 Trust Index and #1114 customs picker refusals are live). `strale-wt-checkin` is still the unregistered 2026-10-28 remnant; untouched, dated path used. Read-only scripts ran from the trunk (410342c8; the two newer commits touch no metrics or scripts used here). **Nothing written to production. No email sent** (Microsoft 365 connector used read-only). No code change this run.

## Headline

1. **Week 2026-11-30 at day 5: €79.80 from 10 payers, largest 60.0%** (commercial pack). Per-day pace ≈ the closed week (€126.23/7 ≈ €18.0/day vs €79.80 over ~4.4 days ≈ €18.1). The 12-01 x402 dip did not become a trend in revenue terms. No week verdict drawn.
   - Second sources: CEO dashboard trailing 7 days €134.86 (36 buyers incl. free/one-off, identity 100%, spend €1.86); daily business emails €22.09 (12-01), €23.51 (12-02), €15.93 (12-03).
   - Closed week 11-23 unchanged: €126.23, 12 payers, top share 64.6% (€81.60 vs €44.63), 6 new / 6 returning, 3 bought on >1 day, falling from €190.35.
2. **OpenRegister exhausted 2026-12-02 10:31Z by one registered account's German batch** — `german-company-data` + `invoice-verify-de`, `kyb-complete-de`, `kyb-essentials-de` auto-suspended by the vendor tower until reset 2026-12-07T00:29Z (≈01:30 Swedish). Details below.
3. Quiet list 24 (unchanged count; composition rolled). Largest €5.11 at 62 days.
4. x402 alerts: WARNING 12-03 10:02Z (86/24h, 2 wallets), **CRITICAL 12-03 22:13Z (40/24h vs ~231)**, WARNING 12-04 10:25Z (98/24h, 1 wallet, top buyer still settling). Revenue pace above says the rail and the top buyer are fine; the volume baseline includes burst days. Not a defect.

## Finding: German lookups out until Monday (OpenRegister free allowance)

- Vendor tower: OpenRegister 0/500 (was 315/500 on 11-30 and 12-01). Code: name lookup = 11 credits (autocomplete 1 + details 10), refusals after autocomplete = 1 credit (`german-company-data.ts` header and flow), so credit use matches answered volume; no waste path found.
- `who-called --slug german-company-data --days 7 --errors`: 54 registered calls, 32 completed, 22 failed (4 × "credits are exhausted (HTTP 402)", the rest "No confident match" / "Ambiguous" refusals — correct). Harness 0, x402 0.
- Read-only per-account breakdown (`transactions`, md5 of user id, non-system): account `78558a16…` (registered since 2026-10-29; 299+ transactions across url-to-text, page-speed, UK officers, pubmed, weather, etc. — the bulk-work account from the 11-23/11-24 entries) made **41 German lookups on 12-02** (Stockholm day): 28 completed (€5.60), 13 failed (9 refusals, 4 × 402 at 10:31:37Z). Inputs: a list of German trades/engineering SMEs (Heizung/Sanitär/Elektro/Metallbau). Account `b21b68b4…` ran ~6 German lookups/day 11-25..11-28 (2 completed, 4 refused, same names daily: "Vela Coworking GmbH", "Kranich Consulting GmbH" refused; "Nordlicht Software GmbH" answered 6× in 3 days = ~55 credits on repeats).
- Decision (mine, no escalation): OpenRegister Pro €59/month break-even ~295 paid lookups/month at €0.20 (GOALS 2026-08-27 entry, denominator-corrected 09-06). Demand asked-for this month ≈ 41 + ~6/day from a broad-testing account; not at break-even, and the standing no-fixed-costs-before-recurring-revenue rule decides it. Nothing bought. Trigger recorded in GOALS: re-open if 78558a16 returns to German after the 12-07 reset and exhausts it again within a week.
- Possible future saving, not built: a short per-company cache of OpenRegister detail responses would save ~10 credits per repeat (b21b68b4's daily repeats). Needs OpenRegister terms on caching/redistribution checked first (vendor-data lane, DEC-20261023-A). Left as a next-session option, not started.

## The "paying customer gone quiet (33h)" alert (12-03 21:12Z)

- Identified read-only as `b21b68b4…` (paid 12 of 14 days, ~€5.80/14d): last transaction 2026-12-02T12:13Z (csv-to-json, completed). Its calls after the German suspension at 10:31Z succeeded, so we were not broken for it; payments are settling for others. Its last German call was 12-01 13:11Z (refusal). `unverified:` any link between the suspension and its silence — no evidence it tried German after 10:31Z. No contact (customer-data boundary). Watch only.

## Follow-ups from 12-01

- `customs-duty-lookup`: no transactions in the last 3 days, so the live refusal from #1112 could not be observed; #1114 (picker answers as refusals) is merged and live (production 134a0487). Still pending a real call.
- `pubmed-search` 3-day check: 17 registered paying calls, **0 failed** (harness 4 refusals on empty query, by design). Pacing fix holding.
- `url-to-text` (largest-volume tool of 78558a16, ~20% failed lifetime): 7-day registered 453 calls / 95 failed; grouped errors are a long tail of robots/anti-bot refusals, ToS-blocked sources (Reddit, Trustpilot, Facebook), PDFs (correct redirect to pdf-extract), upstream 404/410/429, 2 timeouts, 2 fetch failed. No dominant cause; no defect.

## A2 inbox (read-only; nothing sent)

All folders since 12-01 07:00Z (24 shown of 47 total in that search incl. Junk overlap; Junk newest 10 read). No replies on `awaiting_reply` rows (HMRC CNS433, DataCircle, probe402). DataCircle (11-27) and probe402 follow-up still wait on Petter's go. New mail is pitches (Polkulab reply 12-02 on payee checks, Plainsight x402 data, "Ernest" Bazaar-audit, vet402 "0 seller-side failures across 176 listings", NutriGraph, acquisition bot, Middesk webinar) and receipts/notices (Dilisense invoice 12-01, Coinbase account notices 12-01, Coinbase receipt 12-03). Own alerts read against data above; `cert-transparency-search` 80% test budget = harness; fixture-drift emails = the same three suites as 12-01.

## Health

- Production 134a0487 = origin/main. `scheduled:outcomes`: ok. Main CI scheduled runs green (Production watch 12-03/12-04, Website rebuild, Published MCP contract 12-03).
- Issues: no `deploy-not-live`, `package-contract`, `production-watch-pending`; `production-watch` #856 (`ingest-ee-directors`, RIK 403) unchanged.
- Vendor tower ACTION NEEDED: OpenRegister (new, above); standing eSortcode 403 / `uk-cop-check` suspended; Anthropic and CDP spend readings missing; cobalt-intelligence, einsearch, sec-api-io without account records. Serper 48,698/50,000.
- `fixtures:drift`: only `estonian-company-data` (same as 12-01; paid, refused by ALLOW_MATRIX for internal_test; no spend). No action.

## Stale work

- Open PRs: only draft #730 (waits on DEC-20261024-A items 2/5). B2b hygiene (trunk): 0 red, 2 yellow (handoff = this file; 23 stale local branches, other sessions' / held for PR #687). B3 unchanged. Nothing deleted.

## Decisions and recurring rows (C/E)

- Decision queue: no `preauthorized_notice` items; `approval_required` items unchanged.
- GOALS.md: new 2026-12-04 entry (German exhaustion + week pace). BUDGET.md: mid-week row. RECURRING.yaml: `daily-run`, `inbox-and-outbox` → 2026-12-04. **Weekly rows still overdue** (`weekly-review`, `weekly-free-callers`, `weekly-listings`, last 2026-11-10): need the private campaign workspace; left overdue, not marked done.
- LESSONS.md: no incident this run. The German exhaustion is the vendor ceiling working as designed (tower suspended, honest refusal), not a failure-family incident.

## Next session

1. Monday 12-07 after ~01:30 Swedish: confirm the tower restored `german-company-data` and the three DE bundles; then watch whether 78558a16 returns to German (the re-open trigger).
2. Optional: read OpenRegister's terms on caching detail responses; if permitted, a 24h per-company cache would stop repeat lookups burning credits.
3. `customs-duty-lookup`: observe the first real call since #1112/#1114.
4. Close week 11-30 on Monday with the commercial pack.
5. Still open: `us-company-data` free-text names from a key-holding session; R3 x402 watch exit receipt; the three weekly rows from a session with the private workspace; DataCircle reply and probe402 follow-up on Petter's go.
