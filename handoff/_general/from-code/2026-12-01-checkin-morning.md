Intent: run the daily operating session under DAILY-RUN.md (scheduled "morning" task, Tuesday 2026-12-01, about 08:00 Swedish time): measure, sweep inbox, health and stale work, close yesterday's follow-ups, fix what the measurements exposed, and record it.

# 2026-12-01 operating session

Proactivity level 5. Batch worktree `strale-wt-checkin-1201` on `chore/checkin-2026-12-01` from `origin/main` fdd1fd42 (= production `/health` commit fdd1fd42fa04, so yesterday's pubmed pacing is live). `strale-wt-checkin` is still the unregistered 2026-10-28 remnant; untouched, dated path used. Read-only scripts ran from the trunk (same commit) while `npm ci` finished. **Nothing written to production. No email sent** (Microsoft 365 connector used read-only).

## Headline

1. **Week 2026-11-23 stays closed at €126.23 from 12 payers** (commercial pack). Week 11-30 in progress, day 2: €18.49, 5 payers, largest 47.1%. No conclusion drawn from it.
   - Second source: CEO dashboard trailing 7 days to 07:26Z €116.08 (window now starts mid-week-of-11-23 and holds one more quiet Monday; consistent). Daily summary email for 11-29 = €21.95, matching yesterday's implied figure.
2. Quiet list 24 (was 23): one €0.50 payer crossed 7 days. Largest €6.58 at 61 days. Nothing new to act on.
3. **x402 WARNING 03:10Z: 88 settled in 24h vs ~241/day, 1 distinct paying wallet** — second low day running (Sunday 87). The pack's week-in-progress (€18.49 over day 1 + part of day 2) is roughly half the closed week's daily average. `unverified:` whether this is a trend; one wallet is the same pattern as the concentration finding. Next session: read week 11-30 at day 3–4 before saying anything in the brief beyond "watching".
4. D10 free funnel: 73 IPs / 343 calls over 90 days; November 43 IPs.

## Defect found and fixed: customs-duty-lookup told buyers "source unavailable" when the real answer was "use a longer code"

- Follow-up 2 from 11-30. `who-called --slug customs-duty-lookup --days 14 --errors`: 5 paying calls, 4 failed — 2 × "Source unavailable … disallows this path" (x402, 11-28 `630492` IN→DE and 11-30 `850760` CN→DE), 1 × split code (845811, 11-17, picker worked), 1 × US destination (correct refusal). Inputs read read-only from `transactions`.
- Cause, verified live with curl: `trade.ec.europa.eu/robots.txt` disallows only `/access-to-markets/*/search?`; the results path the tool reads is allowed. But Access2Markets now answers a code it cannot resolve directly (split further, or not listed) with **HTTP 302 to `/access-to-markets/en/search?…`**. The render followed it into the robots refusal. 845811 and 610910 (the picker test codes) now redirect too, so the picker path that worked on 11-17 is effectively dead. 847130 and 8507600010 answer 200.
- Fix (`apps/api/src/capabilities/customs-duty-lookup.ts`, `redirectsToSearch`): one `safeFetch` of the permitted results URL with `maxRedirects: 0, returnOnRedirectCap: true, acquisitionMethod: "public_page_read"` — robots checked on that URL, the redirect is never followed or requested — body discarded. Location path `/access-to-markets/<lang>/search` → `inputRefusal` on `hs_code` in the house style (`'hs_code' must be the full 8- or 10-digit code…`), so it is unbilled and never counts against the tool or opens the breaker. Probe transport/timeout errors fall through to the render (old behaviour); a block status (401/403/407/429) or robots/challenge refusal on the results URL stops the call without rendering (DEC-20261023-A: no second route after a no).
- Tests: `robots-permitted-sources.test.ts` +6 (31 total). **Discrimination:** 4 of the new tests fail against origin/main fdd1fd42's executor and all 31 pass with the fix; the timeout fall-through test passes on both by design (behaviour preserved). Receipt: `archive/receipts/2026-12-01-test-run-customs-duty-lookup-search-redirect.json`. Live probe against the real source: 850760/630492 → redirect detected; 847130/8507600010 → not. `npm run typecheck` clean (after building `packages/mcp-server` and `packages/sdk-typescript` in the fresh worktree). `validate-capability.ts --slug customs-duty-lookup`: all checks pass.
- Independent same-provider review, separate read-only context. Round 1 GO-with-changes: MEDIUM refusal type (plain Error counted toward the breaker), MEDIUM probe failure aborted the call, LOW/MEDIUM block status ignored then re-fetched by render — all applied with tests. Round 2 GO; LOW house-style message applied; LOW the two pre-existing picker throws stay plain Errors (out of scope, follow-up below).
- Not changed: manifest. The description already says split codes are refused with the codes to use; it is still true in substance (now: "use the full code"), the codes are no longer listed because the picker lives on the disallowed page.

## Other signals

- `fixtures:drift`: `estonian-company-data` dependency_health on `{"company_name":"Bolt"}` vs manifest `{"registry_code":"17449106"}`, 1 run 0 passed. Second source (`test_results`, 30 days): that suite's only run was 2026-11-30 10:40Z, one manual sweep of all 8 suites after #1110, refused by ALLOW_MATRIX (`paid_prepaid` vs `internal_test`) — the paid-tool guard working, no spend. The suite is never scheduled (paid). The 13:47Z drift email also lists `webhook-test-payload` and `sql-generate` (30-day window); not actionable under the 14-day conjunction. No action.
- `pubmed-search` after yesterday's deploy (07:37Z 11-30): last 24h 17 registered paying calls, 0 failed (was ~4% failing). Early; re-check at 3 days.

## A2 inbox (read-only; nothing sent)

All folders since 11-30 07:00Z (6), Junk newest 10. No replies on `awaiting_reply` rows. DataCircle (11-27) still waits on Petter's go; probe402 follow-up still overdue on the same go. New mail is pitches: x402 interop (Fujita), Polkulab, MoneroDir, AI-workforce, Cyber Monday. Own alerts read against data (x402 above; `brazilian-company-data` test budget 89% — harness).

## Health

- Production fdd1fd42 = origin/main. `scheduled:outcomes` ok. Issues: no `deploy-not-live`, `package-contract`, `production-watch-pending`; `production-watch` #856 (`ingest-ee-directors`, RIK 403) unchanged.
- Vendor tower ACTION NEEDED, standing items only (eSortcode 403 / `uk-cop-check` suspended; Anthropic and CDP spend readings missing; three providers without account records). Serper 48,810/50,000. OpenRegister 315/500 for the third day — consistent with no paid OpenRegister calls; harmless before the 12-07 reset.

## Stale work

- Open PRs: only draft #730 (waits on DEC-20261024-A items 2/5). B2b hygiene (trunk): 0 red, 2 yellow (no handoff yet = this file; 23 stale local branches, other sessions' / held for PR #687). B3 unchanged. Nothing deleted.

## Decisions and recurring rows (C/E)

- Decision queue: no `preauthorized_notice` items. RECURRING.yaml: `daily-run`, `inbox-and-outbox` set to 2026-12-01. **Weekly rows still overdue** (`weekly-review`, `weekly-free-callers`, `weekly-listings`, last 2026-11-10): need the private campaign workspace; left overdue, not marked done.
- LESSONS.md: an upstream behaviour change surfaced as a misleading failure to buyers; closest family F7 (state drift: the source moved under the tool). Single incident; no third strike.

## Next session

1. After this PR deploys: confirm `/health`, then a production call of `customs-duty-lookup` with 850760 CN→DE from a key-holding session (or watch `who-called`) — expect the `'hs_code' must be…` refusal, not "Source unavailable".
2. Follow-up: make the two picker throws in `customs-duty-lookup.ts` `inputRefusal`s too (they still count toward the breaker).
3. Week 11-30 at day 3–4: is the x402 dip one wallet's quiet days or a trend?
4. `pubmed-search` 3-day check for the registered buyer.
5. Still open: `us-company-data` free-text names from a key-holding session; R3 x402 watch exit receipt (due from 12-01); the three weekly rows from a session with the private workspace; DataCircle reply and probe402 follow-up on Petter's go.
