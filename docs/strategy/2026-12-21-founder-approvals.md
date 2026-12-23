# Founder approvals, 2026-12-21 (DEC-20261221-B)

On 2026-12-21 the Strale master session (session_01CR5YPsyHpCgqVKcS7bGmQt) listed
what was waiting on Petter, with a recommendation for each, and asked: "Should I go
ahead with the trucking check, the three blocks and the four one-word items?" Petter
replied in session: **"Yes to all of them"**.

This file records what that approved. It is the decision record cited as
DEC-20261221-B by the ToS blocklist entries below.

| # | Approved | Where it lands | Status |
|---|---|---|---|
| 1 | Build the US carrier check (FMCSA register: does the carrier exist, is it active, may it haul), €0.05 a call, **only after its free test passes**. The other company-data items on the agent-verticals shortlist (weekly supplier re-check, "who runs this shop", tender winner check) stay held by DEC-20261220-B until a buyer appears. *Amended 2026-12-23 by DEC-20261223-A:* that hold no longer applies to a new tool that meets its limits and conditions; the order of work stays. | Shortlist item 2 in `docs/research/2026-12-21-agent-verticals-synthesis.md` (lands with strale-io/strale#1177). The test: read the FMCSA attribution notice and the data.transportation.gov terms, pull ten Company Census records, and check that one record answers "exists, active, may haul" and that the terms allow reuse. The build follows the Capability Onboarding Protocol (DEC-20260320-B) on the keyless census file. The optional QCMobile API key needs a Login.gov account in Petter's name and is not part of this approval. | Free test next. |
| 2 | Add amazon.com, Ticketmaster and equasis.org to the ToS blocklist, applying the DEC-20261023-A never lane. The session read "amazon.com" as Amazon's storefronts in every market plus its short links, and "Ticketmaster" as every market; Petter approved the three names, not that wording. | `apps/api/src/lib/tos-blocklist.ts`: Amazon's storefronts in every market plus `amzn.to` and `amzn.eu` (Amazon sued Perplexity's shopping agent over automated access in November 2025 and won a district-court injunction in March 2026; the status after appeal is unverified); Ticketmaster in every market; `equasis.org`. Ticketmaster's official API hosts (`app.`, `developer.`) and Amazon's documentation hosts (`aws.amazon.com`, `docs.aws.amazon.com`, `developer.amazon.com`) and `amazonaws.com` stay reachable. | Done in the PR that adds this file. The two live tools whose test pages were on Amazon (`product-reviews-extract`, `return-policy-extract`) moved in the manifests to a product page on webscraper.io's scraping test site and to Strale's own terms page (IKEA was tried first and dropped: its terms bar automated reads). The matching database test rows still point at Amazon; the correction step is tracked in `docs/programs/agent-verticals/tracks.yaml` T3. |
| 3 | "Go" on the Access2Markets terms question (DQ-48). | OUTBOX row `a2m-terms-confirmation`. The recipient is the Commission's Access2Markets contact form, not an email address, so under DEC-20261221-A Petter submits it himself with the drafted text. | DQ-48 answered, and stays `your_call` until the Commission replies (the DQ-40 pattern); waiting for Petter to submit the form. |
| 4 | Close DQ-33. | `docs/company/DECISION-QUEUE.md`. | Closed. |
| 5 | Confirm DEC-20261024-A item 2 (T7 re-scoped small: ship the production readers with deploy verification, drop the parity, coverage and closure proofs) and item 5 (the infrastructure window for the review's steps 1–5). For the stale branches in strale-io/strale PR 687, keep none. | DEC-20261024-A's "Petter to confirm" on items 2 and 5 is now met; item 4 (daily-run cadence) is unchanged by this. Deleting remote branches is denied to sessions, so the 687 branches stay until Petter or a permitted route removes them. | Recorded. |
| 6 | Approve audio transcription: self-hosted, so audio reaches no third party; PII classification `approval_required`; transcripts follow the 90-day content redaction. | Built by a lane on the async-jobs path, through the Capability Onboarding Protocol. | Approved; build to be dispatched. |

Not part of this approval, still waiting on Petter: signing the Dilisense DPA and the
Privacy page text, the 24 compliance texts in strale-io/strale PR 747, and the choice of
a second geocoder for `address-geocode` (a spend decision; options with prices to come).

## Later the same day: three tools switched off (vendor terms)

The master session listed four items for Petter. Items 2 to 4 asked to switch off
three paid tools whose upstream terms do not permit Strale's use. Under
DEC-20261023-A that is a never lane item: reselling against vendor terms. Petter
replied in session: **"2-4 are ok"**. Deactivating revenue earners is
founder-gated (DEC-20260812-A), and this reply is that approval.

| Tool | Price | Why | Route back |
|---|---|---|---|
| `us-sec-filings-extended` | EUR 0.25 | Resells sec-api.io. Its pricing page allows "redistribution and reselling" only on the Enterprise & Institutions plan, and Strale has no sec-api.io plan. | Rebuild on the SEC's own free EDGAR APIs in a later lane, then relist. |
| `stock-quote` | EUR 0.05 | Calls an undocumented Yahoo Finance endpoint. Yahoo's terms forbid collecting data by automated means and reusing it for any commercial purpose. | Relist only on a licensed market-data source. |
| `ticker-lookup` | EUR 0.05 | Calls an undocumented Yahoo Finance endpoint (same terms). | Relist only on a licensed source. |

Where it lands:

- All three are in `DEACTIVATED` (`apps/api/src/capabilities/auto-register.ts`).
- Startup-migration block 0168 records the reasons in the database. It also
  withholds any solution that has one of the three as a step. No solution in the
  repository's catalogue does.
- `vendor-terms.data.json` gains records for sec-api.io and Yahoo Finance,
  both `prohibited`.
- `vendor-terms.ts` lists both hosts as prohibited upstreams.

Item 1, Cobalt's price above the EUR 0.02 to 1.00 band: Petter answered that
Cobalt charges USD 2 a call, so the price has to be above that. The number
itself is still his to choose. Cobalt is not changed here.

## Later the same day: Cobalt US company lookups (DEC-20261221-C)

Petter approved in session on 2026-12-21 adding Cobalt Intelligence's US Secretary
of State company lookup (`us-company-data-cobalt`) to the catalogue, at a price
outside the €0.02 to €1.00 band, which needs his explicit yes (DEC-20260815-A).

| What | Decided |
|---|---|
| Price | **€2.50 a call**, on the wallet and on x402 (x402 converts the same catalogue price). Outside the band; Petter's explicit yes. |
| Spend cap | **USD 50 a month** of Strale's spend with Cobalt, which at Cobalt's USD 2.00 a lookup (pay as you go, month to month) is **25 lookups per UTC calendar month**. A hard cap in code, counted before the call is sent; once used, calls are refused unbilled until the first of the next month (UTC). |
| Vendor terms | From Cobalt's email of 2026-04-21: USD 2.00 a lookup pay as you go, no minimum stated, redistribution permitted, overage not applicable to pay as you go. |
| Activation | Only once Petter has set `COBALT_API_KEY` in Railway. Until then the tool is neither listed nor servable on any rail. |

Where it lands: the cap is `COBALT_MONTHLY_CAP` in `apps/api/src/lib/vendor-monthly-cap.ts`,
taken in `apps/api/src/capabilities/us-company-data-cobalt.ts` before the request; the
key gate is the Cobalt provider's `credentialsRequired` in
`apps/api/src/lib/dependency-manifest.ts` and startup-migration block 0170
(`apps/api/src/startup-migrations/blocks/0170-list-cobalt-when-keyed.ts`), which lists
the tool at €2.50 with x402 once the key is set. The vendor facts are recorded on the
`cobalt-intelligence` row of `config/vendors.yaml`.

What still waits on Petter (DQ-50 in `docs/company/DECISION-QUEUE.md`): setting
`COBALT_API_KEY` in Railway, and putting Cobalt's email of 2026-04-21 in the repository
so the resale permission is recorded as written permission rather than `unverified`.
Raising the cap is a new spend decision.
