Intent: DEC-20261220-B layer 1 — cut failed paid-tool attempts where the cause is ours (side session, branch claude/failed-calls-digest).

## What changed
- Part A: daily failure digest (`apps/api/src/lib/failure-digest.ts`), posted to the bus through `deliverToBus`; dormant until the bus env is set; scheduled with `registerJobSync` (the `job_schedule` row is the ledger, so no migration and no migration block). Error signatures are normalised before leaving the process (hosts, URLs, emails, IPs, numbers, quoted text and anything after a colon removed).
- Part B: `tos_policy` split into `target_blocked` (the site blocked us) and `policy_blocked` (our own rules); all consumers updated.
- Part C: fixes in dns-lookup, domain-age-check, tech-stack-detect, meta-extract, url-to-text, page-speed-test, image-to-text, address-geocode; one-retry on robots.txt fetch. Each has a regression test that failed before and passes after. Nothing gets around a site's block.
- Part D/E: `docs/operations/fetch-access-rules-review.md`; `weekly-failed-calls` row in RECURRING.yaml; link from DAILY-RUN.md.

## For follow-up
- Other tools using the `startsWith("http")` pattern (bare domains likely fail the same way): accessibility-audit, annual-report-extract, api-health-check, competitor-compare, domain-contact-extract, email-finder, email-pattern-discover, header-security-check, html-to-pdf, job-posting-analyze, landing-page-roast, link-extract, og-image-check, pricing-page-extract, privacy-policy-analyze, product-reviews-extract, return-policy-extract, screenshot-url, seo-audit, structured-scrape, terms-of-service-extract, url-health-check, url-to-markdown, website-carbon-estimate, website-to-company. Use `toFetchUrl` from `lib/target-input.ts`.
- failure-digest is NOT added to `job-watch-contract.json`.
- image-to-text: bad-image and non-JSON-answer failures now count against the caller or the capability differently; watch the quality floor after deploy (quarantine risk if "failed to extract" climbs).
- `alert-bus.ts` severity widened to include "info"; session #108 also edits alert-bus/business-summary, so a small merge conflict is possible.

## Evidence
Receipt: archive/receipts/2026-12-21-test-run-failed-calls.json.
Unverified until the digest runs in production: blocked share by cause, timeouts, whether image-to-text crosses the quality floor, whether the 3-redirect cap matters.
