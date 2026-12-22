Intent: DEC-20261220-B layer 1, round 3. Fewer paid calls should fail for reasons that are ours: bare-domain inputs, ReceitaWS 429s, translate 400s, and a check of url-to-text. Branch `claude/failed-calls-round3`.

## What changed
- **Bare-domain inputs (31 tools).** The tools that took a URL used `x.startsWith("http") ? x : "https://" + x`, or checked `startsWith("http://")` and `startsWith("https://")` separately. Both now call `toFetchUrl` (`lib/target-input.ts`). A bare "example.com" already worked on most of these tools, so the premise needs correcting. The real failures were:
  - page-exists and uptime-check refused every bare domain.
  - A bare domain beginning with "http" (httpbin.org, httpstat.us) was left without a scheme on every tool.
  - An upper-case scheme ("HTTPS://…") was given a second prefix.

  Each tool keeps its own SSRF and validation guards. Skipped because they are deactivated: email-finder and phishing-site-check. Left unchanged on purpose: annual-report-extract (the link comes from a page it scraped, not from the caller) and the relative-link resolution in terms-of-service-extract and privacy-policy-analyze.
- **brazilian-company-data.** A ReceitaWS 429 is now an unbilled `UpstreamUnavailableError` with `ownBudget`: fault strale, not counted against the tool. It honours Retry-After up to 10 s through `withRetry`. In-process cooldown: Retry-After capped at 120 s, or 20 s when none is sent. Calls inside the cooldown are refused without being sent. The cooldown is per replica.
- **translate.**
  - Production logs (Dec 15–17) show 11 paid GET /x402/translate calls answered 400 after payment verification. None came after Dec 17.
  - No schema-mismatch log was written, so `text` and `target_language` were both present as strings.
  - The most likely cause is the gateway's required-field check counting an empty value as missing, together with a manifest that required `target_language` although the executor defaults it to English. This is not proven: there is no database access here to read `failed_requests` or the failed transaction rows.
  - Fix part one: `manifests/translate.yaml` no longer requires `target_language`, and its description says it defaults to English and accepts codes such as pt-BR.
  - Fix part two: `validateX402Input` now says when a required field "was sent empty". The message still starts "Missing required fields: …", so existing callers and tests are unaffected.
- **url-to-text.** Checked; no change. Every failing path throws:
  - a network error;
  - a non-2xx answer, as targetUnavailable or a block status;
  - a PDF or binary body, as an inputRefusal.

  `target-fetch-failures.test.ts` already covers these. The only billed answer with poor content is a site's own 200 page.

## Evidence
- Before fix: `archive/receipts/2026-12-22-test-run-failed-calls-round3-before-fix.json`. The new tests were run against origin/main sources and 67 failed: 58 bare-domain, 4 ReceitaWS, 4 translate, 1 validation message.
- After: `archive/receipts/2026-12-22-test-run-failed-calls-round3-after.json` (462 passed, 0 failed, 10 files).
- Checkers passed: claims, context, design, docs, models, env, migrations, vendors, vendor-terms, coverage-matrix.
- tsc reports errors only in files untouched here, all from the strale-mcp package link that is missing in this worktree.
- `src/lib/actionable-errors.test.ts` fails here for the same missing link ("Cannot find package 'strale-mcp/tools'"). That is environmental.

## Still open
- **Production input_schema for translate:** the manifest edit does not reach the database on deploy. Someone with production database authority must run `npx tsx scripts/sync-manifest-canonical-to-db.ts translate --fields input_schema` (dry run first). Until then the x402 rail still requires `target_language`, but the 400 now says whether it was sent empty.
- **ReceitaWS:** a block that persists stays unbilled and never counts against the quality floor. The digest will still show it.
- **Deploy:** there are no migration blocks. Executors are auto-registered at startup (`capabilities/auto-register.ts`), and `lib/x402-input-validation.ts` is imported by `routes/x402-gateway-v2.ts`. After deploy, check `/health/version` for the build SHA.
