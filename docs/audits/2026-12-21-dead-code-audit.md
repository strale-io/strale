# Dead-Code Audit: `apps/api/src/`, `scripts/`, and npm Scripts

- **Date:** 2026-12-21 (Stockholm time, CET)
- **Commit audited:** `29ed4c81ce34e8568199ca4f00f1a988ea0c79ce` (`main`)
- **Scope:** Files and exports in `apps/api/src/` and `scripts/`, plus npm scripts in `package.json` and `apps/api/package.json`
- **Mode:** Report only — no code or scripts were deleted or modified.

## Summary

| Category | Safe to delete | Probably dead | Unsure |
| --- | ---: | ---: | ---: |
| Files (`apps/api/src/`, `scripts/`) | 10 | 18 | 34 |
| Exports (`apps/api/src/`, `scripts/`) | 40 | 20 (+15 barrel re-exports) | 1 (+664 internal-only note) |
| npm scripts (`package.json`, `apps/api/package.json`) | 4 | 4 | 19 |

## Methodology & Dynamic/External Entrypoints Checked

Before classifying any item as dead, every candidate was checked against:

1. **TypeScript AST module graph** across all 2,051 `.ts`/`.tsx`/`.mts`/`.cts`/`.js`/`.jsx`/`.mjs`/`.cjs` files in the repository (static `import`, `export ... from`, `export * from`, `import * as`, `require()`, `typeof import()`, `new URL(..., import.meta.url)`, and dynamic `import()` including `.then(...)` destructuring).
2. **Dynamic imports & workers/subprocesses:**
   - `apps/api/src/capabilities/auto-register.ts`: loads `apps/api/src/capabilities/<slug>.ts` for every `manifests/<slug>.yaml` not in `DEACTIVATED` (359 manifests, 44 slugs in `DEACTIVATED`, 31 of which still have `.ts` files on disk), plus 4 explicit provider modules under `apps/api/src/capabilities/providers/`.
   - `apps/api/src/capabilities/lib/readability-convert.ts` -> `readability-worker.ts` (`new Worker`).
   - `apps/api/src/capabilities/lib/overture-places/client.ts` -> `worker.ts` (`child_process.fork`).
   - `apps/api/src/lib/test-runner.ts:516` -> `import("./situation-assessment.js").then(({ assessMassTestFailure }) => ...)` (live; excluded).
   - `scripts/ci/ocr-probe.mjs` -> calls `installedLanguages` from compiled `dist/capabilities/lib/ocr/engine.js` inside Docker CI (live; excluded).
   - `apps/api/src/jobs/test-scheduler.ts:697` -> dynamically imports `../diagnostics/self-heal-check.js` (live; excluded).
   - `apps/api/src/test-support/crash-child.ts` -> spawned by `do.crash-recovery.integration.test.ts` (live; excluded).
3. **Test discovery & fixtures:**
   - `apps/api/vitest.config.ts` auto-discovers `src/**/*.test.ts` and loads `src/test-env-setup.ts`.
   - `.github/workflows/ci.yml:598` runs `node --test scripts/production-watch/*.test.mjs`, covering `watch.test.mjs` and `demonstrate-alerts.test.mjs`.
   - Non-code data/fixture files read via `fs` (`disposable-domains.txt`, `body-reader-baseline.json`, `canonical/jcs-vectors.json`, `ocr/fixtures/riksdagen-mot-1975-36.pdf`, `__fixtures__/**`, `*.snap`, `scripts/production-watch/known-failures.json`) were verified live and excluded.
4. **Build, deploy, CI, hooks, and agent configs:**
   - All `.github/workflows/*.yml`, `package.json`, `apps/api/package.json`, `Dockerfile`, `.githooks/*`, `.claude/*`, `.codex/hooks.json`, `.agents/*`, and `config/scheduled-mechanisms.yaml` (which documents Railway's `strale-digest-cron` running `apps/api/dist/jobs/daily-digest.js`).
   - `package.json`'s `prepare` script is an npm lifecycle hook invoked automatically by `npm ci` / `npm install` (live; excluded).
5. **Exact `rg` verification:** Every listed file, export, and npm script was verified with ripgrep (`rg`) from the repository root; the exact command and observed non-self matches are recorded below.

---

## Safe to delete

High-confidence dead items with zero runtime, test, CI, hook, or documented workflow callers.

### Safe to delete — npm scripts (4)

| Package & Script | Target command | Why it is dead | Search evidence |
| --- | --- | --- | --- |
| `package.json` -> `db:generate` | `npm run db:generate --workspace=apps/api` | **Broken target:** `apps/api/package.json` has no `db:generate` script (removed per `DEC-20260420-A` / `DEC-20260511-C`). Zero invocations. | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+db:generate\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 1 match (self in `package.json:11`) |
| `package.json` -> `db:migrate` | `npm run db:migrate --workspace=apps/api` | **Broken target:** `apps/api/package.json` has no `db:migrate` script. Zero invocations. | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+db:migrate\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 1 match (self in `package.json:12`) |
| `package.json` -> `db:push` | `npm run db:push --workspace=apps/api` | **Broken target:** `apps/api/package.json` has no `db:push` script. Zero invocations. | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+db:push\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 1 match (self in `package.json:13`) |
| `apps/api/package.json` -> `lint:ssrf-inventory` | `node scripts/check-ssrf-inventory.mjs` | **Broken via workspace:** `.github/workflows/ci.yml:416-424` explicitly notes invoking it via workspace ENOENTs (cwd `apps/api/`) and runs `node apps/api/scripts/check-ssrf-inventory.mjs` directly instead. Zero live invocations. | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+lint:ssrf-inventory\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 0 matches |

### Safe to delete — Files (10)

> Note: Seven of the `apps/api/src/` one-off scripts below appear in `apps/api/scripts/console-allowlist.json`. `check-no-new-console.mjs` exits `0` (with a shrink-nudge) when an allowlisted file is deleted, so deleting them will not fail CI, though pruning their allowlist entries keeps the allowlist tidy.

| File | Last touched / role | Search evidence (non-self matches across `apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/`) |
| --- | --- | --- |
| `apps/api/src/scripts/dk-cvr-retry-2026-05-06.ts` | 2026-05-06 one-off CVR retry diagnostic | `rg -n "dk-cvr-retry-2026-05-06" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 2 non-self hits: `apps/api/scripts/console-allowlist.json:24`, comment in `apps/api/src/lib/paid-call-guard.ts:48` |
| `apps/api/src/scripts/audit-live-registries.ts` | 2026-05-06 one-off EU registry audit | `rg -n "audit-live-registries" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 non-self hits: `console-allowlist.json:23`, comment in `dk-cvr-retry-2026-05-06.ts:6`, comment in `paid-call-guard.ts:47` |
| `apps/api/src/db/backfill-output-examples.ts` | 2026-04-20 quarantined one-off backfill | `rg -n "backfill-output-examples" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit: `console-allowlist.json:6` |
| `apps/api/src/db/backfill-synthetic-examples.ts` | 2026-04-15 one-off backfill | `rg -n "backfill-synthetic-examples" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit: `console-allowlist.json:9` |
| `apps/api/src/db/lib/jsonb-value.ts` | Helper imported **only** by the two dead backfills above (delete together with them) | `rg -n "jsonb-value" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 non-self hits: `backfill-output-examples.ts:8`, `backfill-synthetic-examples.ts:8`, `apps/api/scripts/archive/README.md:57` |
| `apps/api/src/db/backfill-schedule-tiers.ts` | 2026-04-11 one-off tier backfill | `rg -n "backfill-schedule-tiers" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit: `console-allowlist.json:7` |
| `apps/api/src/db/backfill-solution-prices.ts` | 2026-04-11 one-off price backfill | `rg -n "backfill-solution-prices" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit: `console-allowlist.json:8` |
| `apps/api/src/db/backfill-maintenance-class.ts` | One-off maintenance-class backfill | `rg -n "backfill-maintenance-class" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit: `console-allowlist.json:5` |
| `scripts/backfill-solution-schemas.mjs` | 2026-04-09 one-off DB backfill taking `<DB_URL>` CLI arg | `rg -n "backfill-solution-schemas" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 0 non-self hits |
| `scripts/audit-capability-adoption-state.ts` | 2026-04-08 one-off audit with hardcoded `c:/Users/pette/Projects/strale-frontend` path | `rg -n "audit-capability-adoption-state" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 0 non-self hits |

### Safe to delete — Unused exports in live files (40)

None of these symbols is imported by any file or referenced inside its own file (all are dead declarations or dead re-exports).

| Location | Symbol & kind | Search evidence |
| --- | --- | --- |
| `apps/api/src/capabilities/lib/browserless-extract.ts:23-28` | Re-exports `fetchRenderedHtmlFresh`, `fetchCompanyPage`, `fetchPage`, `WebProviderOptions`, `WebProviderResult` (5 re-exports) | AST import graph + `rg -n "browserless-extract" apps/ scripts/ packages/` (no importer pulls any of these 5 symbols from `browserless-extract`; callers import directly from `web-provider.ts`) |
| `apps/api/src/capabilities/lib/readability-convert.ts:32-33` | Type re-exports `MarkdownOptions`, `ReadabilityResult` (2 re-exports) | AST import graph + `rg -n "readability-convert" apps/ scripts/ packages/` (no importer pulls either type from `readability-convert`) |
| `apps/api/src/capabilities/lib/tech-signatures.ts:80` | `type TechCategory` | `rg -n -w "TechCategory" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/capabilities/lib/vat-derivation.ts:127` | `function canDeriveVat` | `rg -n -w "canDeriveVat" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/capabilities/us-company-data.ts:27` | Type re-export `MatchConfidence` | AST import graph + `rg -n "us-company-data" apps/ scripts/ packages/` (no file imports `MatchConfidence` from `us-company-data`) |
| `apps/api/src/lib/capability-readiness.ts:252` | `function isReady` | `rg -n -w "isReady" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/company-enrich/structured-metadata.ts:71` | `function stripHtmlComments` | `rg -n -w "stripHtmlComments" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/daily-digest/index.ts:149-150` | Re-exports `saveSnapshot`, `getYesterdaySnapshot`, `DigestData` (3 re-exports) | AST import graph + `rg -n "daily-digest/index" apps/ scripts/ packages/` (callers import only `gatherDigestData` from `index.ts` and import `saveSnapshot`/`DigestData` directly from `snapshots.ts`/`types.ts`) |
| `apps/api/src/lib/data-provider.ts:54` | `function hasChain` | `rg -n -w "hasChain" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/digest-compiler.ts:616` | `function getTestActivitySummary` | `rg -n -w "getTestActivitySummary" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/lifecycle.ts:36` | `interface TransitionResult` | `rg -n -w "TransitionResult" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/manifest-sync-fields.ts:331` | `function writableColumns` | `rg -n -w "writableColumns" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/manifest-sync-fields.ts:335` | `export { TEXT_ARRAY_OID }` | `rg -n -w "TEXT_ARRAY_OID" apps/ scripts/ packages/` -> 0 non-self hits (internal constant still used on line 183; `export` line 335 is unused) |
| `apps/api/src/lib/manifest-text-sync.ts:2` | Re-export `TEXT_COLUMNS` | AST import graph + `rg -n "manifest-text-sync" apps/ scripts/ packages/` (all callers import `TEXT_COLUMNS` from `manifest-publication-policy.ts`) |
| `apps/api/src/lib/onboarding-gates.ts:263` | `type PiiCategory` | `rg -n -w "PiiCategory" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/onboarding-gates.ts:278` | `type Art22Classification` | `rg -n -w "Art22Classification" apps/ scripts/ packages/` -> 6 hits, all in `compliance-profile.ts` which declares its own `export type Art22Classification` at line 68; 0 imports from `onboarding-gates.ts` |
| `apps/api/src/lib/progressive-unlock.ts:87` | `function getUnlockMap` | `rg -n -w "getUnlockMap" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/provenance-builder.ts:77` | `function buildProvenance` | `rg -n -w "buildProvenance" apps/ scripts/ packages/` -> 1 non-self hit: comment only at `apps/api/src/routes/audit.ts:247` |
| `apps/api/src/lib/provenance-builder.ts:235` | `function hashString` | `rg -n -w "hashString" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/quality-aggregation.ts:244` | `function getSolutionQuality` | `rg -n -w "getSolutionQuality" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/receipt/manifest-snapshot.ts:51` | `type SubjectKind` | `rg -n -w "SubjectKind" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/receipt/receipt-lifecycle.ts:65` | `const TERMINAL_RECEIPT_STATUSES` | `rg -n -w "TERMINAL_RECEIPT_STATUSES" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/receipt/receipt-lifecycle.ts:91` | `const TERMINAL_REASONS` | `rg -n -w "TERMINAL_REASONS" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/related-items.ts:44` | `function getRelatedCapabilities` | `rg -n -w "getRelatedCapabilities" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/site-access.ts:51` | `const STRALE_PAGE_HEADERS` | `rg -n -w "STRALE_PAGE_HEADERS" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/trust-helpers.ts:16` | `function getTestResultsForSlugs` | `rg -n -w "getTestResultsForSlugs" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/trust-helpers.ts:193` | `function getLatestCompleteRunForSolution` | `rg -n -w "getLatestCompleteRunForSolution" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/vat-derivation.ts:73` | `function deriveVatIT` | `rg -n -w "deriveVatIT" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/vat-derivation.ts:82` | `function deriveVatES` | `rg -n -w "deriveVatES" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/wallet-service.ts:70` | `class WalletNotFoundError` | `rg -n -w "WalletNotFoundError" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/middleware/request-context.ts:54` | `const logUserContext` | `rg -n -w "logUserContext" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/routes/auth.ts:37` | Re-export `TRIAL_CREDITS_CENTS` | AST import graph + `rg -n "TRIAL_CREDITS_CENTS" apps/ scripts/ packages/` (all callers and `apps/web/src/lib/code-facts.ts:35` read from `apps/api/src/lib/trial-eligibility.ts`) |
| `apps/api/src/routes/public-trust.ts:42` | `const PUBLIC_SOLUTION_TRUST_FIELDS` | `rg -n -w "PUBLIC_SOLUTION_TRUST_FIELDS" apps/ scripts/ packages/` -> 0 non-self hits |
| `scripts/claims-lib.mjs:36` | `function isDirectInvocation` | AST import graph + `rg -n "claims-lib" apps/ scripts/ packages/` (no file imports `isDirectInvocation` from `claims-lib.mjs`; other scripts define or import their own copy) |
| `scripts/claims-lib.mjs:45` | `const VOICE_PATH` | `rg -n -w "VOICE_PATH" apps/ scripts/ packages/` -> 0 non-self hits |
| `scripts/design-lib.mjs:16` | Re-export `trackedFiles` | AST import graph + `rg -n "design-lib" apps/ scripts/ packages/` (no file imports `trackedFiles` from `design-lib.mjs`) |
| `scripts/protocol-coverage-lib.mjs:57` | `const ROUTER_WORD_TARGET` | `rg -n -w "ROUTER_WORD_TARGET" apps/ scripts/ packages/` -> 0 non-self hits |
| `scripts/receipts-lib.mjs:29` | `const README_PATH` | AST import graph + `rg -n "receipts-lib" apps/ scripts/ packages/` (no file imports `README_PATH` from `receipts-lib.mjs`) |

---

## Probably dead

Likely dead, but deleting requires either updating a guard/ratchet/test allowlist, confirming a legacy CLI has been superseded, or confirming an unused test hook/barrel re-export isn't intentionally kept for future use.

### Probably dead — Files (18)

| File | Why it is probably dead (and caveats before deleting) | Search evidence |
| --- | --- | --- |
| `apps/api/src/capabilities/lib/name-resolver.ts` | Zero importers anywhere. **Caveat:** listed in `apps/api/scripts/upstream-catch-baseline.json:329` (must prune that entry if deleted). | `rg -n "name-resolver" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 2 non-self hits (`upstream-catch-baseline.json:329`, comment in `llm-capability-costs.ts:196`) |
| `apps/api/src/lib/interrupt-sender.ts` | 734-line module exporting only `sendInterruptEmail`; zero importers anywhere. **Caveat:** deleting requires removing it from `apps/api/src/lib/email-templates.test.ts:43`, `scripts/design-lib.mjs:41`, `scripts/empty-inputs.test.mjs:116`, and updating the description in `config/env-manifest.yaml:127`. | `rg -n "interrupt-sender" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 4 non-self hits (the 3 lint/test lists + `env-manifest.yaml` prose); `rg -n -w "sendInterruptEmail" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/jobs/fix-lifecycle-anomalies.ts` | 2026-04-21 one-time DB repair script; zero callers. **Caveat:** listed in two guard allowlists (`no-boot-relative-timers.test.ts:49`, `x402-eligibility.guard.test.ts:71`). | `rg -n "fix-lifecycle-anomalies" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 non-self hits (2 test allowlists + comment in `lib/lifecycle.ts:10`) |
| `apps/api/src/lib/probe-agents.ts` | Written 2026-08-15 (`#251`); zero importers and zero tests. Measurement populations live in `apps/api/src/lib/metrics/populations.ts`. | `rg -n "probe-agents" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 0 non-self hits; `rg -n "isProbeAgent\|PROBE_UA_SQL_PATTERNS" apps/ scripts/` -> self only |
| `apps/api/src/lib/entity-validation.ts` | DEC-20260409-B Phase 1 helper; zero production callers (only imported by its own unit test `entity-validation.test.ts`). Company matching uses `lib/company-name-match.ts`. | `rg -n "entity-validation" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`apps/api/src/lib/entity-validation.test.ts:8`) |
| `apps/api/src/lib/gate4b-solution-dryrun.ts` | Only imported by archived `apps/api/scripts/archive/gate4b-retrospective.ts` and re-exported unused by `onboarding-gates.ts:432`. | `rg -n "gate4b-solution-dryrun" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 non-self hits (`archive/gate4b-retrospective.ts:12`, `archive/README.md:21`, `onboarding-gates.ts:432`) |
| `apps/api/src/capabilities/australian-company-data.ts` | Permanently deactivated in `auto-register.ts:121-133` as a duplicate of live direct-API `au-company-data.ts`; zero code/test importers. **Caveat:** also remove its manifest (`manifests/australian-company-data.yaml`) and `data/error-codes.ts:82` entry if retiring. | `rg -n "australian-company-data" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 0 imports; only `auto-register.ts`, `data/error-codes.ts:82`, `backfill-maintenance-class.ts:260`, archive script, and historical `audit-report.*` |
| `apps/api/src/db/generate-availability-tests.ts` | 2026-04-11 bulk test-generator CLI; superseded by `lib/test-generation.ts` + `onboard.ts`. | `rg -n "generate-availability-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`console-allowlist.json:10`) |
| `apps/api/src/db/generate-correctness-tests.ts` | 2026-04-11 bulk test-generator CLI. | `rg -n "generate-correctness-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`console-allowlist.json:11`) |
| `apps/api/src/db/generate-edge-case-tests.ts` | 2026-04-11 bulk test-generator CLI. | `rg -n "generate-edge-case-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`console-allowlist.json:12`) |
| `apps/api/src/db/generate-negative-tests.ts` | 2026-04-11 bulk test-generator CLI. | `rg -n "generate-negative-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`console-allowlist.json:13`) |
| `apps/api/src/db/generate-schema-tests.ts` | 2026-04-11 bulk test-generator CLI. | `rg -n "generate-schema-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`console-allowlist.json:14`) |
| `apps/api/src/db/generate-tests.ts` | 2026-04-11 bulk test-generator CLI. | `rg -n "generate-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 4 non-self hits (`console-allowlist.json:15` + comments in `generate-correctness-tests.ts`, `test-generation.ts`, `test-input-generator.ts`) |
| `apps/api/src/db/audit-onboarding.ts` | 2026-03-20 onboarding audit CLI; zero callers. | `rg -n "audit-onboarding" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`console-allowlist.json:3`) |
| `apps/api/src/db/manual-test-rerun.ts` | 2026-05-05 manual test-rerun CLI; zero callers. | `rg -n "manual-test-rerun" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 2 non-self hits (`console-allowlist.json:16`, comment in `test-runner.test.ts:264`) |
| `scripts/validate-schema-coherence.ts` | 2026-04-09 Gate 3 standalone validator; logic superseded by `apps/api/src/lib/onboarding-gates.ts`. | `rg -n "validate-schema-coherence" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 0 non-self hits |
| `scripts/validate-solution-graph.ts` | 2026-04-09 Gate 4a standalone validator; superseded by `onboarding-gates.ts`. | `rg -n "validate-solution-graph" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 0 non-self hits |
| `scripts/validate-solution-input-mappings.ts` | 2026-04-09 Gate 1 standalone validator; superseded by `onboarding-gates.ts`. | `rg -n "validate-solution-input-mappings" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 0 non-self hits |

### Probably dead — Exports (20 + 15 barrel re-exports)

| Location | Symbol & kind | Why probably dead | Search evidence |
| --- | --- | --- | --- |
| `apps/api/src/capabilities/auto-register.ts:641` | `function resetAutoRegisterCacheForTests` | Test-reset hook with zero test callers | `rg -n -w "resetAutoRegisterCacheForTests" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/capabilities/lib/openapi-resolver.ts:66` | `function __resetOpenapiTokenCacheForTests` | Test-reset hook with zero test callers | `rg -n -w "__resetOpenapiTokenCacheForTests" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/public-ops-visibility.ts:71` | `function resetWithdrawnCacheForTests` | Test-reset hook with zero test callers | `rg -n -w "resetWithdrawnCacheForTests" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/seller-rank.ts:99` | `function __resetSellerRankCache` | Test-reset hook with zero test callers | `rg -n -w "__resetSellerRankCache" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/routes/platform-facts.ts:84` | `function _resetCacheForTests` | Test-reset hook with zero test callers | `rg -n -w "_resetCacheForTests" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/web3-assurance/source-quality.ts:123` | `function resetSourceQuality` | Test-reset hook with zero test callers | `rg -n -w "resetSourceQuality" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/capabilities/swedish-company-data.ts:303` | `export { ORG_NUMBER_RE }` | Comment says "Re-export regex for tests", but no test imports it | AST import graph + `rg -n "swedish-company-data" apps/ scripts/ packages/` -> 0 importers of `ORG_NUMBER_RE` |
| `apps/api/src/lib/capability-onboarding.ts:803` | `function onCapabilityReactivated` | Never imported or called; only named in a log message string | `rg -n -w "onCapabilityReactivated" apps/ scripts/ packages/` -> 1 non-self hit: string literal at `apps/api/src/jobs/invariant-checker.ts:322` |
| `apps/api/src/lib/x402-settlement-intent.ts:353` | `function markRecorded` | Never imported or called | `rg -n -w "markRecorded" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/solution-pricing.ts:149` | `function recomputeAllSolutionPrices` | Only imported by dead `apps/api/src/db/backfill-solution-prices.ts` | `rg -n -w "recomputeAllSolutionPrices" apps/ scripts/ packages/` -> 2 non-self hits, both in `backfill-solution-prices.ts:5,17` |
| `apps/api/src/lib/gate5-path-coverage.ts:377` | `function retrospectiveCheck` | Only imported by archived `apps/api/scripts/archive/gate5-retrospective.ts` and re-exported unused by `onboarding-gates.ts:439` | `rg -n -w "retrospectiveCheck" apps/ scripts/ packages/` -> 3 non-self hits (`archive/gate5-retrospective.ts:12,18`, `onboarding-gates.ts:439`) |
| `apps/api/src/lib/onboarding-gates.ts:432,439` | Re-exports `runSolutionDryRun`, `retrospectiveSolutionDryRun`, `retrospectiveCheck` (3 re-exports) | Zero live importers from `onboarding-gates.ts` | `rg -n "runSolutionDryRun\|retrospectiveSolutionDryRun\|retrospectiveCheck" apps/ scripts/` -> only source files + archived scripts |
| `apps/api/src/lib/metrics/actor-identity.ts:91` | `const ACTOR_VIEW` | Exported view-name constant with zero callers | `rg -n -w "ACTOR_VIEW" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/metrics/instruments.ts:120` | `function firstObserved` | Corroboration helper with zero callers | `rg -n -w "firstObserved" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/metrics/metrics.ts:69` | `function payerIdentities` | Metric query with zero callers | `rg -n -w "payerIdentities" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/metrics/populations.ts:190` | `const isUnknownCaller` | SQL predicate with zero callers | `rg -n -w "isUnknownCaller" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/dependency-manifest.ts:835` | `const CAPABILITY_OVERRIDES` | Explicitly marked "documentation, no runtime behavior" | `rg -n -w "CAPABILITY_OVERRIDES" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/lib/discovery-source.ts:131` | `const KNOWN_VENUES` | Comment references doc; zero code callers | `rg -n -w "KNOWN_VENUES" apps/ scripts/ packages/` -> 0 non-self hits |
| `scripts/protocol-extraction-lib.mjs:140` | `function extractClaudeSectionText` | Comment says "Used by mirror-generation scripts", but no script imports it | `rg -n -w "extractClaudeSectionText" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/web3-assurance/index.ts:28-44` | 15 unused barrel re-exports (`inferTargetType`, `inferChain`, `getEvaluator`, `Web3AssuranceRequest`, `Web3AssuranceResponse`, `EvaluatorContext`, `EvaluatorResult`, `Evaluator`, `EvaluatorPriority`, `TargetType`, `Action`, `Verdict`, `Mode`, `SlaSpec`, `VerdictResult`) | Only `compose`, `computeVerdict`, and `getEvaluators` are imported from `web3-assurance/index.ts` (and `getEvaluators` only by archived `smoke-web3a.ts`); internal files import directly from `./types.ts`, `./composer.ts`, `./verdict.ts` | AST import graph + `rg -n "web3-assurance/index" apps/ scripts/ packages/` |

### Probably dead — npm scripts (4)

| Package & Script | Target command | Why probably dead | Search evidence |
| --- | --- | --- | --- |
| `apps/api/package.json` -> `lint:no-external-column-access` | `node scripts/check-no-external-column-access.mjs` | Never invoked in CI, hooks, or other scripts; `.github/workflows/ci.yml:434` calls `node apps/api/scripts/check-no-external-column-access.mjs` directly. | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+lint:no-external-column-access\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 0 matches |
| `package.json` -> `mcp:build` | `npm run build --workspace=packages/mcp-server` | Never invoked in CI, hooks, Dockerfile, or scripts (CI and Dockerfile run `npm --workspace=packages/mcp-server run build` directly). | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+mcp:build\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 0 matches |
| `package.json` -> `mcp:dev` | `npm run dev --workspace=packages/mcp-server` | Zero invocations or doc references anywhere in the repo. | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+mcp:dev\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 0 matches |
| `package.json` -> `handoff:baseline` | `node scripts/handoff/handoff-check.mjs baseline` | Zero invocations or doc references anywhere in the repo. | `rg -n "npm\s+(--workspace=\S+\s+)?run\s+handoff:baseline\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` -> 0 matches |

---

## Unsure

Items that nothing imports or invokes automatically in runtime/CI, **but** have a clear operational, compliance, reactivation, reproducibility, or manual-CLI rationale and should not be deleted without explicit confirmation.

### Unsure — Files (34)

| File(s) | Why it is unsure | Search evidence |
| --- | --- | --- |
| `apps/api/src/lib/chain-integrity-windows.ts` (including unused export `orderingDisclosureText` at line 97) | Only imported by `chain-integrity-windows.test.ts` (never wired into runtime routes yet), **but** explicitly documented as a permanent compliance/audit disclosure record for the 2026-05-04 to 2026-08-21 hash-chain window. | `rg -n "chain-integrity-windows" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`chain-integrity-windows.test.ts:16`); `rg -n -w "orderingDisclosureText" apps/ scripts/ packages/` -> 0 non-self hits |
| `apps/api/src/db/audit-tests.ts` | Unimported standalone CLI, **but** actively maintained as recently as 2026-11-02 (`#878` paid-call-guard) and read by `apps/api/src/lib/nested-value.test.ts:13`. | `rg -n "audit-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 non-self hits (`console-allowlist.json:4`, `nested-value.test.ts:13`, comment in `paid-call-guard.ts:36`) |
| `apps/api/src/db/seed-tests.ts` | Unimported standalone CLI, **but** actively maintained as recently as 2026-11-02 (`#878` paid-call-guard). | `rg -n "seed-tests" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 non-self hits (`console-allowlist.json:19`, comments in `generate-correctness-tests.ts:10` and `paid-call-guard.ts:35`) |
| `apps/api/src/web3-assurance/middlewares/agentkit.ts`, `express.ts`, `hono.ts`, `langgraph.ts` (4 files) | Zero importers anywhere in the repo, **but** explicitly staged as future standalone packages (`@strale/web3-assurance-*`, post-PMF). `agentkit.ts`, `express.ts`, and `langgraph.ts` are also tracked in `apps/api/src/lib/body-reader-baseline.json:126-128`. | `rg -n "middlewares/(agentkit\|express\|hono\|langgraph)" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 hits, all in `body-reader-baseline.json` |
| **22 parked / withheld capability executors in `apps/api/src/capabilities/`:** `business-license-check-se.ts`, `crypto-price.ts`, `docker-hub-info.ts`, `ecb-interest-rates.ts`, `email-finder.ts`, `employer-review-summary.ts`, `eu-court-case-search.ts`, `eu-trademark-search.ts`, `flight-status.ts`, `gdpr-fine-lookup.ts`, `ip-geolocation.ts`, `ip-risk-score.ts`, `keyword-suggest.ts`, `linkedin-url-validate.ts`, `patent-search.ts`, `product-search.ts`, `salary-benchmark.ts`, `token-security-check.ts`, `trustpilot-score.ts`, `us-court-search.ts`, `wallet-risk-score.ts`, `website-to-company.ts` | Skipped at runtime by `DEACTIVATED` in `apps/api/src/capabilities/auto-register.ts` and imported by nothing (not even tests), **but** each carries a documented reactivation or rebuild trigger in `auto-register.ts` (commercial licence, API key, EU egress, or API migration). *(Note: 8 other `DEACTIVATED` executors — `annual-report-extract.ts`, `approval-security-check.ts`, `github-user-profile.ts`, `host-exposure-lookup.ts`, `lithuanian-company-data.ts`, `officer-search.ts`, `phishing-site-check.ts`, `price-compare.ts` — are still imported by tests or scripts and therefore omitted here.)* | `auto-register.ts` `DEACTIVATED` map + `rg -n "from.*<slug>\|import\(.*<slug>" apps/ scripts/ packages/` -> 0 code/test imports for all 22 slugs |
| `apps/api/src/capabilities/lib/lithuanian-classifiers.ts` | Imported **only** by deactivated `apps/api/src/capabilities/lithuanian-company-data.ts` (skipped by `auto-register.ts`, though still tested by `lithuanian-company-data.test.ts`), and tracked by `config/reference-data.yaml:1241` (`npm run refdata:check`). | `rg -n "lithuanian-classifiers" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 3 non-self hits (`lithuanian-company-data.ts:7`, `config/reference-data.yaml:1239,1241`) |
| `scripts/guard-worktree-isolation.mjs` | Not wired into `.githooks/`, `.claude/settings.json`, `.codex/hooks.json`, or `package.json`, **but** covered by `apps/api/test/guard-worktree-isolation.test.ts` and referenced in `docs/project/protocol-coverage.yaml`. | `rg -n "guard-worktree-isolation" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (`apps/api/test/guard-worktree-isolation.test.ts:28`) |
| `scripts/m2-closure-verify-private-rows.mjs` | Zero CI or `package.json` callers, **but** explicitly documented as an operator-only M2 closure verification CLI (not CI because it reads private data). | `rg -n "m2-closure-verify-private-rows" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> 1 non-self hit (comment in `scripts/m2-closure-apply-g1-rule.mjs:64`) |
| `scripts/robustness/r1-adversarial-case.mts` + `scripts/robustness/r1-adversarial-drive.sh` (2 files) | Zero CI or `package.json` callers (they only reference each other), **but** retained as the reproducibility harness for `archive/receipts/2026-11-11-check-robustness-r1-*.json` (closed in `#1007`). | `rg -n "r1-adversarial-(case\|drive)" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> mutual reference only |
| `scripts/social/typefully_tracking.py` + `scripts/social/test_typefully_tracking.py` (2 files) | Zero CI or `package.json` callers, **but** added 2026-11-09 (`#985`) as the standalone operator/agent social-scheduling boundary CLI with its own `unittest` suite and `scripts/social/README.md`. | `rg -n "typefully_tracking" apps/ scripts/ packages/ .github/ .claude/ .codex/ .githooks/ package.json Dockerfile config/` -> only `test_typefully_tracking.py:3` and `scripts/social/README.md` |

### Unsure — Exports (1 + internal-only note)

| Location | Symbol & kind | Why unsure | Search evidence |
| --- | --- | --- | --- |
| `apps/api/src/startup-migrations/blocks/0149-publish-dilisense-source-text.ts:121` | `const DQ46_OLD_PEP_LIMITATION_TITLE` | Unused anywhere (neither externally nor inside block 0149), **but** startup-migration blocks are append-only and content-hashed in `startup-migrations.ledger.json` — editing the block file breaks `npm run migrations:check`. | `rg -n -w "DQ46_OLD_PEP_LIMITATION_TITLE" apps/ scripts/ packages/` -> 0 non-self hits |

> **Note on over-exported internal-only symbols (not listed individually above):** The AST pass also identified **664** exported declarations across `apps/api/src/` and `scripts/` (363 value/function/const/class exports + 301 type/interface exports, plus 19 helper exports inside append-only `startup-migrations/blocks/*`) that are never imported by another file, **but are used inside their declaring file**. Those are live code with an unnecessary `export` keyword rather than dead code.

### Unsure — npm scripts with zero automation callers, used as manual developer/operator CLIs (19)

None of these scripts is invoked by `.github/workflows/`, `.githooks/`, `.claude/`, `.codex/`, `Dockerfile`, or another `package.json` script, **but** each is a documented manual developer, generator, or operator CLI (verified via `rg -n "npm\s+(--workspace=\S+\s+)?run\s+<name>\b" .github/ .githooks/ .claude/ .codex/ package.json apps/ scripts/ Dockerfile` returning 0 automated workflow/hook callers):

- **`package.json` (13):**
  - `dev` — standard local API dev server (`npm run dev --workspace=apps/api`).
  - `context:generate`, `research:index`, `design:tokens:generate`, `design:web-tokens`, `env:example`, `vendors:view` — documented manual regeneration scripts (referenced in error/nudge messages of their respective `*:check` scripts and in docs).
  - `sources:robots-check` — manual wrapper for `apps/api/scripts/check-source-robots-access.ts` (note: `weekly-drift.yml:87` runs `npx tsx apps/api/scripts/check-source-robots-access.ts` directly, while `docs/company/LESSONS.md:1330,1360` documents `npm run sources:robots-check`).
  - `refdata:due` — manual wrapper for `scripts/check-reference-data.mjs --due` (note: `weekly-drift.yml:237` runs `node scripts/check-reference-data.mjs --due` directly; `scripts/handoff/orient.mjs` prints `npm run refdata:due`).
  - `digest:shadow` — manual wrapper for `scripts/digest-shadow.mjs` (note: `m3-digest-shadow.yml` runs `npx tsx scripts/digest-shadow.mjs` directly; slated for retirement after T7 per `docs/strategy/2026-10-23-way-of-working-review.md:245`).
  - `receipt` — documented manual receipt-writing CLI (`AGENTS.md`, `scripts/receipts-lib.mjs`).
  - `handoff:orient` — documented Codex session-orientation CLI (`AGENTS.md`).
  - `verify-role:check` — documented operator role check (`handoff/_general/from-code/2026-10-31-verify-role-and-serper-aftermath.md`).
- **`apps/api/package.json` (6):**
  - `start` — standard Node start script (`node dist/index.js`); `Dockerfile` runs `CMD ["node", "apps/api/dist/index.js"]` directly.
  - `test:watch` — standard interactive Vitest watch mode for local development.
  - `digest` — manual wrapper for `tsx src/jobs/daily-digest.ts` (Railway's `strale-digest-cron` runs `node apps/api/dist/jobs/daily-digest.js` directly per `apps/api/railway-config.md:183`).
  - `digest:preview` — manual local HTML preview generator (`tsx src/jobs/digest-preview.ts`).
  - `vendor:status` — documented morning-sweep CLI (`docs/company/DAILY-RUN.md`).
  - `fixtures:drift` — documented morning-sweep CLI (`docs/company/DAILY-RUN.md`).
