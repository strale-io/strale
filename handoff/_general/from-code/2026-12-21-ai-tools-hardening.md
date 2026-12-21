Intent: Phase 1 audit item 1.2, "AI tools hardened" (branch claude/audit-p1-ai-tools). Decision: DEC-20261221-A, `docs/strategy/2026-12-21-ai-tools-hardening-decision.md`.

## What changed
- Daily AI spend breaker (`lib/ai-spend-breaker.ts`, table `ai_spend_daily`, startup block 0166). Cap EUR 5/day (env `AI_DAILY_SPEND_CAP_CENTS` overrides), alerts at 50% and 80%, typed refusal above the cap that never counts against a tool's health. It sits inside `createAnthropicClient`, so every model call is covered.
- Shared helper `capabilities/lib/llm-structured.ts` (system prompt, fenced customer text, zod check). `extractJsonWithLlm` always sends the system prompt, takes an optional schema, and refuses prompts over 300,000 characters before any model call.
- Migrated: translate, summarize, classify-text, web-extract (4k tokens, capped instruction, no raw model text in errors), invoice-extract, risk-narrative-generate (schema, every flag must cite a check in the input, otherwise the algorithmic fallback; no more silent score 50).
- Digest: model repointed to the current Sonnet, "pre-revenue" wording removed, output validated by zod, alert when the analysis falls back two runs in a row.
- Ratchet test lists the direct model callers not yet migrated; it can only shrink.

## Evidence
- After: `archive/receipts/2026-12-21-test-run-ai-tools-hardening-after.json, then 2026-12-21-test-run-ai-tools-hardening-after-ci-fixes.json after the CI fixes` (513 passed, 0 failed).
- Before-fix: `archive/receipts/2026-12-21-test-run-ai-tools-hardening-before-fix.json` (new tests against origin/main sources: 32 failed).
- Block 0166 checked by hand on a local Postgres 17: created, idempotent on rerun, spend row written. The repo's startup-migrations integration test file could not run locally (its beforeAll expects a pre-built schema); CI will run it.

## Not verified
- Production: no DB access here. After deploy, check that `ai_spend_daily` exists and `/health/version` shows the build SHA (DEC-20260504-C).
- The breaker caches 15 s per replica, fails open if the DB is down, and counts timed-out calls as zero, so it can overshoot slightly.
- Fallback-twice digest alert counts in-process; a restart resets it (delays, never false-alarms).

## Next slice (not migrated)
annual-report-extract, business-license-check-se, code-review, contract-extract, cookie-scan, image-to-text, landing-page-roast, pdf-extract, receipt-categorize, resume-parse, structured-scrape, us-company-data, website-to-company, plus ~70 `extractJsonWithLlm` callers that get the system prompt but not yet fencing or a schema. Tools with no own input limit (rely on the 300k backstop): address-parse, company-industry-classify, crontab-generate, dockerfile-generate, email-draft, nginx-config-generate, us-company-data.

## Needs Petter
- Confirm EUR 5/day cap.
- Recommendation only: reprice risk-narrative-generate (model cost can exceed its price). Haiku 5.5 promotion needs a golden-set comparison first.
