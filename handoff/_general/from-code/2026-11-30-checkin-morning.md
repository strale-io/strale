Intent: run the daily operating session under DAILY-RUN.md (scheduled "morning" task, Monday 2026-11-30, about 08:00 Swedish time): close out the week of 2026-11-23, sweep inbox, health and stale work, fix what the measurements exposed, and record it.

# 2026-11-30 operating session

Proactivity level 5. Batch worktree `strale-wt-checkin-2026-11-30` on `chore/checkin-2026-11-30` from `origin/main` 0c2c4c9f (= production `/health` commit 0c2c4c9fb02b). `strale-wt-checkin` is still the unregistered 2026-10-28 remnant; untouched, dated path used. Root `.env` and `apps/api/.env` copied into the worktree (gitignored) for read-only scripts. **Nothing written to production. No email sent** (Microsoft 365 connector used read-only).

## Headline

1. **Week 2026-11-23 closed: €126.23 from 12 payers, 2,453 calls** (commercial pack, `scripts/commercial-brief.ts`). Prior weeks: 11-16 €190.35 (8 payers), 11-09 €62.63, 11-02 €92.25, 10-26 €175.27. Pack verdict: falling against 11-16, which carried one buyer's large batch days.
   - Second source: the daily business-summary emails for 11-23 to 11-28 sum to €104.28; the 11-29 email had not arrived by 07:15Z, so 11-29 is implied at €21.95, consistent with the €19.98 recorded at 15:51Z yesterday. CEO dashboard trailing 7 days to 07:05Z: €126.42 (window shifted by seven hours; consistent).
2. Largest payer 64.6% (€81.60 vs €44.63 from all others; 62.4% the week before). 6 new, 6 returning; 3 payers bought on more than one day; someone paid on all 7 days. Pack: "2 buyers other than the largest came back on a later day" — the `fa6a0cd5` daily pattern recorded yesterday, plus `e3c68534`.
3. New payers' first tools: `fear-greed-index` (2), `classify-text`, `url-to-text`, `uk-company-data`, `customs-duty-lookup`.
4. Quiet list: 23 (unchanged), largest €6.58 at 60 days.
5. Week 11-30 in progress: €2.52, 3 payers, day 1. No conclusion.
6. Free funnel (D10): 74 free IPs over 90 days; November 43 IPs / 125 calls (October 38 / 138).

## Defect found and fixed: pubmed-search over NCBI's rate limit for a paying buyer

- `who-called --slug pubmed-search --days 14 --errors`: one **registered paying account, 338 calls, 13 failed**, all NCBI HTTP 429 — 8 as `PubMed summary returned HTTP 429.` (the esummary step, a bare `Error`), 5 as the esearch step's friendly message. Harness 3 more. NCBI allows 3 requests/s per IP without an API key; each call makes two requests, so the buyer's overlapping calls went over. €0.03 a call, ~€10 in the window.
- Fix (`apps/api/src/capabilities/pubmed-search.ts`): `createEutilsPacer` reserves each E-utilities request's slot synchronously (the Nominatim throttle pattern from #1106), 350 ms apart. A request more than 1.5 s from its slot is not sent: `UpstreamUnavailableError` with `ownBudget`, retryable false → unbilled, fault `strale`, not counted against the tool. Non-ok responses are now typed `UpstreamUnavailableError` (`code: HTTP n`): 429 and 5xx retryable, other 4xx not.
- Tests: `apps/api/src/capabilities/pubmed-search.test.ts` (4 new) plus the existing `free-public-api-capabilities.test.ts`: 14 passed. **Discrimination:** all 4 fail against `origin/main` 0c2c4c9f's executor (with no-op pacer stubs so imports resolve) and pass with the fix. Receipt: `archive/receipts/2026-11-30-test-run-pubmed-search-ncbi-pacing.json`. `npm run typecheck` clean.
- Independent same-provider review, separate read-only context. Round 1 GO with MEDIUMs, all applied: wait cap 2.5 s → 1.5 s (worst-case sync path 23 s, of which 20 s is the two pre-existing 10 s fetch timeouts — not changed here, noted); non-429 4xx no longer retried; LOW: ownBudget refusal not retried; module pacer reset per test (`resetEutilsPacerForTests`). Round 2 GO, LOW only (the 1.5 s default is not pinned by a test; accepted).
- Not done: an NCBI API key would raise the limit to 10/s. That is an account sign-up, founder-gated; not queued, because pacing removes the failures at current volume.

## Other paying failures, last 2 days (error strings read)

Correct refusals or target faults: `dns-lookup` 12 x402 no-record answers (`_dmarc.` lookups), `url-to-text` 14 registered (404/410 targets, two PDFs pointed at `pdf-extract`, anti-bot stops), `url-to-markdown` 7 (robots/403/ToS sources), `german-company-data` 2 low-confidence names, `product-reviews-extract` 2, `job-board-search` 1 (US federal not supported), `redirect-trace`/`screenshot-url` ToS-blocked sources, `customs-duty-lookup` 3 x402 (2 × the EU source's robots.txt disallows the path — a source stop, so the tool cannot answer those requests; 1 × non-EU destination). `country-trade-data` 1 World Bank timeout. `page-speed-test` 1 × 30 s hard timeout (same registered account as yesterday). Nothing else acted on.

- `customs-duty-lookup`: over 14 days 5 paying calls, 1 completed. The robots stop is the DEC-20261023-A rule working; the open question is whether the tool's documented source path is still permitted. **Next session:** read the executor's fetch path against the source's robots.txt and, if the path is now disallowed generally, narrow the tool's description or deactivate it (decided-then-told under the charter). `unverified:` until read.

## A2 inbox (read-only; nothing sent)

All folders since 11-29 15:00Z (3 messages), Junk newest 10, sender search `probe402.com`.
- No new replies. DataCircle's 11-27 reply still waits on Petter's go (bus/brief item from 11-29). probe402: last mail 11-12; follow-up overdue since 11-20, same go.
- Own alerts read against data: x402 WARNING 02:47Z "87 settled in 24h vs ~260/day; top buyer still settling" — a Sunday; the week's settled revenue above is the read. `danish-company-data` test-budget 100% (our harness, 1 call/day).
- Ignored as sales: Polkulab (x402 payee-check pitch), and Junk items already listed 11-29.

## Health

- Production 0c2c4c9f = origin/main. `scheduled:outcomes`: ok. Issues: none under `deploy-not-live`, `package-contract`, `production-watch-pending`; `production-watch` #856 (`ingest-ee-directors`) unchanged, acknowledged to 2026-12-11.
- Vendor tower: ACTION NEEDED, standing items only (eSortcode 403 and `uk-cop-check` retired 11-28; Anthropic and CDP spend readings missing; `cobalt-intelligence`, `einsearch`, `sec-api-io` without account records). Serper 48,814/50,000. OpenRegister 315/500, same reading as yesterday — either no paid OpenRegister calls in 24h or the balance is read less often than daily; `unverified:` which, harmless before the 12-07 reset at that level.
- `fixtures:drift`: nothing actionable (335 suites, 359 manifests).

## Stale work

- Open PRs: only draft #730 (waits on DEC-20261024-A items 2 and 5, bus ask 6876167899).
- B2b hygiene (trunk): 0 red, 2 yellow: no handoff yet (this file); 23 local branches 14+ days old (`b3-*`, `b7-fix-work`, `chore/baseline-record-design-worktree`, `claude/elastic-jang-31905e`, …), other sessions' work and/or held for PR #687's answer. Not deleted.
- B3: unchanged from 11-29 (the `m4/*`, `b3-*`, `rescue/*` set waits on Petter's PR #687 answer).
- #1110 (this morning's main) carried yesterday's follow-up 2: the shared name-extraction guard for five registry tools. Closed.

## Decisions and recurring rows (C/E)

- Decision queue: no `preauthorized_notice` items; founder items unchanged.
- RECURRING.yaml: `daily-run`, `inbox-and-outbox`, `budget-ledger` set to 2026-11-30 (BUDGET.md week of 11-23: ~€2.09 of €50). **Weekly rows still overdue** (`weekly-review`, `weekly-free-callers`, `weekly-listings`, last 2026-11-10, 20 days): they keep aggregates in the private campaign workspace this run cannot reach. Left overdue, not marked done.
- LESSONS.md: the pubmed fix is F1-shaped (a rate-limit our own concurrency caused was counted against the tool). No new family; not a third-strike event.

## Next session

1. After this PR deploys: confirm `/health` carries it, then watch `who-called --slug pubmed-search --days 3 --errors` for the registered buyer: expect no `HTTP 429` lines.
2. `customs-duty-lookup` source path vs robots.txt (above).
3. Still open from 11-29: exercise `us-company-data` with free-text names from a key-holding session.
4. R3 x402 watch exit receipt on or after 2026-12-01.
5. The three overdue weekly rows, from a session with the private workspace.
6. With Petter's go: DataCircle reply and benchmark credit; probe402 follow-up.
