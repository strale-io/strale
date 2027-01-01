Intent: run the daily operating session under DAILY-RUN.md (the scheduled "morning" task, which fired about 16:00 Swedish time on Sunday 2026-11-29): measure the business, sweep the inbox, health and stale work, fix what the measurements exposed, and record what changed. Runs for 2026-11-25 to 2026-11-28 did not happen; this one covers the gap.

# 2026-11-29 operating session

Proactivity level 5. Batch worktree `strale-wt-checkin-1129` on `chore/checkin-2026-11-29` from `origin/main` bf888ce2 (= production `/health` commit bf888ce2e763). `strale-wt-checkin` is still the unregistered 2026-10-28 remnant; untouched, dated path used. Root `.env` and `apps/api/.env` copied into the worktree (gitignored) for read-only scripts. **Nothing written to production. No email sent** (Microsoft 365 connector used read-only).

## Headline

1. **Week 2026-11-23, day 7 of 7 (15:51Z): €124.26 from 12 payers, 2,401 calls** (commercial pack). Still formally in progress; the pack draws no conclusion and neither does this file. Last completed week unchanged: 11-16, €190.35, 8 payers, top share 62.4%. Trailing 7 days on the CEO dashboard: €130.61 (different window; consistent).
2. **Per UTC day, by payer** (`payerFacts` per day, scratch script over `apps/api/src/lib/metrics/commercial.ts`, aggregates only):

   | day | total |
   |---|---|
   | 11-23 | €26.59 |
   | 11-24 | €9.90 |
   | 11-25 | €8.54 |
   | 11-26 | €22.97 |
   | 11-27 | €6.39 |
   | 11-28 | €29.89 |
   | 11-29 (to 15:51Z) | €19.98 |

   Second source: the daily "Strale business summary" emails for 11-24 to 11-29 (previous complete UTC day) read €26.59, €9.90, €8.54, €22.97, €6.39, €29.89. **All six agree to the cent.**
3. **The second buyer paid on all seven days**, with a third elevated day after the two earlier episodes. The 11-24 brief's test ("a third bulk day makes it a recurring customer") is met: by any reading it is now a daily buyer with periodic batch jobs. Another account paid on most days, small amounts.
4. **Largest payer**: 64.8% of the week. The "paying customer gone quiet" CRITICAL on 11-25 and the x402 volume WARNING on 11-27 were this buyer's slow days; it settled on every UTC day.
5. Quiet list 23 payers (unchanged count). New payers last completed week: 2 (first tools `base64-encode-url`, `ssl-check`).

## Defect found and fixed: `us-company-data` searched SEC for the model's refusal sentence

- `who-called --failing --days 5`, x402: `us-company-data` 16 paying calls failed. 12 are correct low-confidence refusals ("No confident SEC EDGAR match for "Indivior ..."", Indivior is a UK company). **4 were `No US company found matching "I cannot determine a US company name from "INDV" alone..."` and `... "INDIVIOR is a UK company, not a US company. There is no US company name in this ..."`.** The model extraction step (`extractCompanyName`) answered in a sentence; the code passed the sentence to EDGAR full-text search. Those messages match no `REFUSAL_MESSAGE_PATTERNS` prefix, so they count as source failures against the breaker and the quality floor (LESSONS.md F1 shape), and the caller gets our model's prose back as if it were a search term.
- Fix (`apps/api/src/capabilities/us-company-data.ts`): the prompt asks for `NONE` when there is no single company; `looksLikeExtractedName` rejects `NONE`/`N/A`/`Unknown`/`Not specified`, replies over 10 words, sentence openers ("I", "Sorry", "Unfortunately", "This", "It", "There", "The request") on replies over 3 words, and "cannot / unable to / no company / not a US company". A rejection throws `CapabilityRefusalError`: `Could not identify a specific US company name in "<input>". Provide the company's legal name, its ticker, or its CIK.` That message starts with the existing registered prefix `Could not identify a specific `, so it is unbilled and invisible to the breaker and floor. The old empty-reply plain `Error` is now the same refusal.
- Tests: `apps/api/src/capabilities/us-company-data.test.ts`, new describe block. Receipt: `archive/receipts/2026-11-29-test-run-us-company-data-prose-refusal.json`. **Discrimination:** all five new refusal cases fail against `origin/main` bf888ce2's executor and pass with the fix (recorded in the receipt). `npm run typecheck` clean (after building the TypeScript SDK and `strale-mcp` in the fresh worktree).
- Independent same-provider review, separate read-only context: **GO**, no HIGH. MEDIUM (fixed before commit): placeholder replies "N/A", "Unknown", "Not specified", "No company name found", "Unfortunately, ..." passed the first heuristic. LOW (accepted): a legal name of more than three words starting "It/This/There/I" or containing "cannot" reaching the model fallback is refused; rare, because exact names resolve earlier through the SEC title map. LOW (fixed): positive controls now include "Itron Inc", "There Inc", "IT Holdings", "I-Mab". LOW (unchanged behaviour): the refusal echoes the caller's input.
- **Same shape elsewhere, not fixed here:** `business-license-check-se`, `cz-company-data`, `danish-company-data`, `estonian-company-data`, `finnish-company-data`, `norwegian-company-data` use the same "Return ONLY the company name" extraction with a plain-`Error` empty check. No production evidence in this window that they returned prose. Follow-up for the Strale master: move the guard to a shared helper and apply it there.

## Other paying failures, last 5 days (error strings read)

Mostly correct refusals: robots/anti-bot stops (`api-health-check` 13, `url-to-markdown`, `url-to-text`, `image-to-text` 5, `page-speed-test`), DNS no-record answers (`dns-lookup` 15), missing inputs (`weather-lookup` 26 of 30: `city` or coordinates required), ambiguous/low-confidence names (`uk-company-data` 7, `german-company-data` 14), unsupported TLDs. Worth a look but not acted on:
- `page-speed-test` 6 × "exceeded 30000ms hard timeout".
- `weather-lookup` 4 × "Ogbomosho" not found (the geocoder knows the city as "Ogbomoso"; a spelling-alias coverage gap, `unverified:` until checked against the geocoder).
- `domain-age-check` 6 × RDAP HTTP 400.
- `wallet-age-check` / `wallet-balance-lookup` 3 × Base RPC (Alchemy) HTTP 403: the standing "only Ethereum enabled on the Alchemy app" item.

## A2 inbox (read-only; nothing sent)

Inbox, all folders, since 11-24 06:00Z (21 messages) and Junk newest 15.
- **DataCircle replied (11-27 17:46 CET, Junk).** They built a counterparty-check benchmark on our suggestion and want to run it. Recorded on the OUTBOX row as `reply_3`, with the recommended reply.
- probe402: still no answer on the re-run; follow-up overdue since 11-20.
- Own alerts read against data: `uk-cop-check` auto-deactivated 11-28 15:26Z after 30 days suspended (below); fixture-drift warnings daily (same two policy-refusal suites, `webhook-test-payload`, `sql-generate`); test-budget 80% warnings for `spanish-company-data` and `cert-transparency-search` (our harness); data-source digests "1 had outages" (not broken out).
- Phishing: "Payment issue on your AWS account" from `noticesdesk.com` (not an AWS domain; we have no AWS bill). Ignored, not clicked.
- Ignored as sales/marketing: Serverdex page claim, MCPPicks listing offer, adctx ads, investor intro, attendee-list seller, CoHear, Sluzen, Alt Auth, AgentMarketIndex, receptionist offer.

## Health

- Production bf888ce2 = origin/main. Scheduled workflows: `scheduled:outcomes` ok (every scheduled workflow's last cron run succeeded). Issues: none under `deploy-not-live`, `package-contract`, `production-watch-pending`; `production-watch` #856 unchanged (acknowledged to 2026-12-11).
- Vendor tower: ACTION NEEDED, standing items only (eSortcode 403 and `uk-cop-check`; Anthropic and CDP spend readings missing; three providers without account records). **Serper healthy, 48,817/50,000, expiry 2027-05-05**: receipt `archive/receipts/2026-11-29-check-vendor-status-serper.json`, which closes robustness T3 signal (1). OpenRegister 315/500 (450 on 11-24, so about 27 a day; resets 12-07, enough at that rate).
- `fixtures:drift`: nothing actionable.
- **`uk-cop-check` retired automatically** (TTL after 30 days suspended; the supplier has answered HTTP 403 since late October). Read-only check: `capabilities.is_active = false`, `x402_enabled = false`, updated 11-28 15:26Z; **no solution has a `uk-cop-check` step** and no solution row changed since 11-27, so the "cascade" removed nothing. Second source: the public solutions list (95) has no solution naming it. Restoring it needs the supplier account fixed, a founder-gated vendor contact.
- x402 settlement watch (R3 signal 2, fix #1060): the only settlement alert in the window was the 11-27 WARNING that says the top buyer still settles; no CRITICAL. Track updated; exit receipt on or after 12-01.

## Stale work

- Open PRs: only draft #730 (waits on DEC-20261024-A items 2 and 5, bus ask 6876167899). #1105 from the 11-24 record has merged (bfa65768); that authority request is closed.
- B2b hygiene (trunk): 0 red, 2 yellow: no handoff yet (this file); the same 14+-day local branches (`b3-*`, `b7-fix-work`, `chore/baseline-record-design-worktree`, `claude/elastic-jang-31905e`), other sessions' work, not deleted.
- B3: oldest remote branches are still the `m4/*`, `b3-*`, `rescue/*` set waiting on Petter's PR #687 answer. Left.

## Decisions (C/E)

- Decision queue: no `preauthorized_notice` items; founder items unchanged.
- RECURRING.yaml: `daily-run`, `inbox-and-outbox` set to 2026-11-29. **Weekly rows still overdue** (`weekly-review`, `weekly-free-callers`, `weekly-listings`, last 2026-11-10, now 19 days): each keeps aggregates in the private campaign workspace this run cannot reach. The D10 free funnel was read (73 free IPs over 90 days; November 42 so far); details stay out of this public file. Left overdue, not marked done.
- Escalation test: the `us-company-data` defect was resolvable and is fixed here. What goes to Petter is authority only: the DataCircle reply, and the probe402 follow-up.

## Next session

1. After this PR deploys: confirm `/health` carries it, then exercise `us-company-data` with `{"company":"find INDV for me"}` from a key-holding session and check it refuses with the new message, unbilled. Also still open: #1100's free-text cases ("TUCOWS INC", "BANK OF AMERICA CORP").
2. Shared name-extraction guard for the six registry executors listed above. Owner: Strale master.
3. The second buyer is now daily: watch its next batch day for clean completion.
4. R3 x402 watch exit receipt on or after 2026-12-01.
5. The three overdue weekly rows, from a session with the private workspace.
6. With Petter's go: the DataCircle reply; the probe402 follow-up.
