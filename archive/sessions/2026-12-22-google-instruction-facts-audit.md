# Audit: Instruction Files (`CLAUDE.md`, `AGENTS.md`, `REVIEW.md`, `WORKTREES.md`) vs Repository Code

**Date:** 2026-12-22
**Audited commit:** `d05a24f` (`origin/main`)
**Scope:** Every concrete factual claim (file paths, scripts, CI wiring, counts, DB tables/columns, line numbers, endpoints, package names, and runtime behaviors) in `CLAUDE.md` (851 lines), `AGENTS.md` (415 lines), `REVIEW.md` (177 lines), and `WORKTREES.md` (107 lines), verified statically against the repository.

---

## Executive Summary

Across the four root instruction files, **23 factual discrepancies** were confirmed against commit `d05a24f`: **6 High-severity** (operational misdirection, silent CI blind spot, failing onboarding template, missing authority amendments in `AGENTS.md`, non-existent verification endpoint), **11 Medium-severity** (wrong line numbers, broken paths, wrong npm package name, retired CLI script still documented as present, stale catalogue/solution counts and country lists, understated scanner/review surfaces), and **6 Low-severity** (stale version/status prose and minor wording drift).

`WORKTREES.md` is the cleanest of the four (almost every concrete fact matches `scripts/handoff/` and `.githooks/`). Most drift concentrates in `CLAUDE.md` (especially legacy `strale-frontend` references, the `Project Structure` tree, the `Capabilities & Quality` prose block, and the minimal manifest template) and in `AGENTS.md`'s Active Decisions list, which has fallen 16 decisions behind `CLAUDE.md`.

---

## Findings (Ranked Most Serious First)

### High Severity

#### 1. `scheduled_testing_eligible` boot-rewrite rule points operators to the wrong durable knob (`CLAUDE.md:421`, `REVIEW.md:151`)
- **Stated:**
  - `CLAUDE.md:421`: *"Test scheduling now filters on `test_suites.scheduled_testing_eligible = TRUE` (DEC-20260503-B), with `external_cost_cents = 0` as the underlying source of truth. A startup migration rewrites the flag on every boot: `SET scheduled_testing_eligible = (external_cost_cents = 0)`. Consequence: hand-editing `scheduled_testing_eligible` is silently reverted at the next deploy; `external_cost_cents` is the only durable knob even though it appears billing-only."*
  - `REVIEW.md:151`: *"Remember that `scheduled_testing_eligible` is rewritten from `external_cost_cents` on every boot."*
- **Actual code:**
  - `apps/api/src/startup-migrations/blocks/0069-reconcile-eligibility-from-cost-class.ts:28-38` owns every classified capability (`c.cost_class IS NOT NULL`) and rewrites `scheduled_testing_eligible = (c.cost_class IN ('free_unlimited', 'free_quota', 'paid_with_free_tier'))` on every boot.
  - `apps/api/src/startup-migrations/blocks/0066-ensure-eligibility-column-and-reconcile.ts:68-97` was narrowed via `UNCLASSIFIED_ONLY` to touch **only** rows where `c.cost_class IS NULL`.
- **Impact:** An operator or agent following `CLAUDE.md:421` and changing `external_cost_cents` on any classified capability will see the change silently overwritten on the next deploy by `capabilities.cost_class`.

#### 2. Weekly platform-facts drift sweep silently skips the frontend — `CLAUDE.md:849` describes a cross-repo guard that does not run on frontend (`CLAUDE.md:846-849`, `AGENTS.md:373-374`)
- **Stated:**
  - `CLAUDE.md:849`: *"The `apps/api/scripts/check-platform-facts-drift.ts` guard (run via `npx tsx`, wired in weekly-drift.yml) catches new hardcoded values introduced into surface files. The weekly cron runs the same sweep across both repos and opens a tracking issue on any drift."*
  - `CLAUDE.md:846` (and `AGENTS.md:373`): *"Frontend consumer: `usePlatformFacts()` hook in `strale-frontend/src/hooks/use-platform-facts.ts`."*
- **Actual code:**
  - In `.github/workflows/weekly-drift.yml:59-65`, `facts-drift` runs `cd apps/api && npx tsx scripts/check-platform-facts-drift.ts --strict` **before** `strale-frontend` is checked out (line 108) and without setting `STRALE_FRONTEND_PATH`.
  - `apps/api/scripts/check-platform-facts-drift.ts:47-49` falls back to the hardcoded Windows path `c:/Users/pette/Projects/strale-frontend`, which does not exist on the Linux Actions runner, causing it to log `(NOT FOUND — frontend checks skipped)` (line 308) and check backend files only.
  - Furthermore, `check-platform-facts-drift.ts:114-129` never scans `apps/web` (the live monorepo website under DEC-20260902-A), and `apps/web` has no `usePlatformFacts()` hook (it is an Astro site consuming `/v1/platform/facts` in `apps/web/src/lib/load-live.ts` and `apps/web/src/lib/machine-readable.ts`).
- **Impact:** Agents rely on a weekly frontend drift check that is effectively a no-op on both `strale-frontend` (wrong step order + missing env var) and `apps/web` (not scanned at all).

#### 3. `Cross-Repo Updates` directs edits to retired `strale-frontend` files and the wrong `AuditRecord` contract target (`CLAUDE.md:820-826`)
- **Stated:** `CLAUDE.md:822-826` tells sessions changing the backend to update `strale-frontend` files:
  - `public/llms.txt` (*"when someone shares strale.dev"*)
  - `public/sitemap.xml` (*"Run: `npx tsx scripts/generate-sitemap.ts` in strale-frontend"*)
  - `src/lib/compliance-types.ts` `AuditRecord` interface, stating `apps/api/scripts/check-shape-contracts.mjs` *"runs in the weekly drift cron with both repos checked out."*
- **Actual code:**
  - The live site is `apps/web` in this monorepo (DEC-20260902-A) at `strale.io` (DEC-20261105-A), where `llms.txt` lives at `apps/web/src/pages/llms.txt.ts` and sitemap at `apps/web/src/lib/sitemap.ts`.
  - `apps/api/scripts/check-shape-contracts.mjs:43, 53-66` no longer checks `strale-frontend/src/lib/compliance-types.ts`. It checks **`apps/web/src/lib/audit-record.ts`** for **both** `AuditRecord` and `AuditStep`.
  - `.github/workflows/weekly-drift.yml:107` explicitly notes: `# AuditRecord shape check no longer needs it: it reads apps/web.` It also runs on every PR in `.github/workflows/ci.yml:643` and `.github/workflows/audit-shape-contract.yml:30`, not just in the weekly cron.
- **Impact:** Agents updating `AuditRecord` or discovery files follow stale instructions pointing to an archived repo and wrong file path.

#### 4. Minimal manifest required fields and template fail `onboard.ts` validation (`CLAUDE.md:445-451`, `500-540`)
- **Stated:**
  - `CLAUDE.md:446-450` lists the required fields for a minimal manifest: `slug`, `name`, `description`, `category`, `price_cents`, `data_source`, `data_source_type`, `transparency_tag`, `freshness_category`, `test_fixtures.health_check_input`, `limitations`.
  - `CLAUDE.md:501-540` gives a copy-paste quick-reference YAML template containing those fields.
  - `CLAUDE.md:517-518` states `gdpr_art_22_classification` is *"Validated at authoring time by `validateCapabilityStructure` (gate 15) against the canonical enum."*
- **Actual code:**
  - `validateManifest()` in `apps/api/src/lib/onboarding-gates.ts:469-555` **requires five fields omitted from both the list and the template**:
    1. `input_schema` with `type: 'object'` and `properties` (`onboarding-gates.ts:474, 498`)
    2. `output_schema` with `type: 'object'` and `properties` (`onboarding-gates.ts:475, 501`)
    3. `maintenance_class` (`onboarding-gates.ts:480-481`)
    4. `processes_personal_data` (boolean, `onboarding-gates.ts:553-555`)
    5. `data_access` (`onboarding-gates.ts:486-489`)
  - Conversely, `validateManifest()` does **not** check `transparency_tag`, `freshness_category`, or `gdpr_art_22_classification` at authoring time. `gdpr_art_22_classification` is validated as **Check 15** inside `gate1_structure` in `validateCapabilityStructure()` (`onboarding-gates.ts:393-407`), which runs on DB-row re-validation rather than YAML manifest authoring.
- **Impact:** Any agent creating a new capability from `CLAUDE.md`'s minimal manifest guide or template immediately fails onboarding validation.

#### 5. `AGENTS.md` Active Decisions & Charter summary are 16 decisions behind `CLAUDE.md`, creating authority contradictions for Codex sessions (`AGENTS.md:275-329`)
- **Stated:**
  - `AGENTS.md:275-295` (*"The IDs every session should know exist"*) lists 14 decisions, stopping at `DEC-20261101-A`.
  - `AGENTS.md:312-315` restates the original DEC-20260815-A charter verbatim: Petter alone decides *"creating accounts, accepting terms, signing agreements, or **contacting a vendor as the company at all**"*.
- **Actual repository (`CLAUDE.md:330-399`):**
  - `CLAUDE.md` records **30** dated bold decisions; **16** are absent from `AGENTS.md`: `DEC-20261221-B`, `DEC-20261221-A`, `DEC-20261220-B`, `DEC-20261220-A`, `DEC-20261219-A`, `DEC-20261105-A`, `DEC-20261029-A`, `DEC-20261027-C`, `DEC-20261027-A`, `DEC-20261026-A`, `DEC-20260910-A`, `DEC-20260904-C`, `DEC-20260904-B`, `DEC-20260904-A`, `DEC-20260903-A`, and `DEC-20260822-A`.
  - In particular, `DEC-20261027-A`, `DEC-20261027-C`, and `DEC-20261221-A` amended the email/vendor-contact and sign-up-preparation rules (sessions draft Outlook emails + `docs/company/OUTBOX.yaml`, Petter sends; sessions may fill sign-up forms up to the final button after go-ahead), and `DEC-20261105-A` established `strale.io` as canonical domain. None of these appear in `AGENTS.md`.
- **Impact:** Codex sessions reading `AGENTS.md` operate under outdated authority boundaries and miss two months of product, security, and operational decisions.

#### 6. Post-deploy verification example endpoint `GET /health/version` does not exist (`CLAUDE.md:713`)
- **Stated:** `CLAUDE.md:713` (Deploy Mechanism Verification Protocol, step 4): *"Query the actual artifact: `\d table` for a column add, `SELECT COUNT(*)` for a backfill, `GET /health/version` for a build SHA, etc."*
- **Actual code:** There is no `/health/version` endpoint anywhere in `apps/api/src/`. The registered health routes in `apps/api/src/app.ts:422-462` are `/health`, `/health/ready`, `/health/deep`, and `/health/jobs`. The build SHA (`commit`, 12-char prefix of `RAILWAY_GIT_COMMIT_SHA`) is returned by **`GET /health`** (`apps/api/src/app.ts:428-433`).
- **Impact:** Agents executing DEC-20260504-C post-deploy verification hit 404 on `/health/version`.

---

### Medium Severity

#### 7. Wrong line number for piggyback test exclusion: `test-runner.ts line 117` (`CLAUDE.md:566`)
- **Stated:** `CLAUDE.md:566`: *"The test scheduler excludes them from all runs (test-runner.ts line 117)."*
- **Actual code:** `apps/api/src/lib/test-runner.ts:117` is `export interface TestRunOptions {`. The piggyback exclusion (`not(eq(testSuites.testType, "piggyback"))`) is at **`apps/api/src/lib/test-runner.ts:219`** (with the `PRINCIPLE C` comment at lines `216-217`).

#### 8. Wrong line number for startup migrations wiring: `index.ts:69` (`CLAUDE.md:706`)
- **Stated:** `CLAUDE.md:706`: *"`runStartupMigrations()` wired into `index.ts:69`"*
- **Actual code:** `apps/api/src/index.ts:69` is a comment inside the `assertDeployIdentity()` block. `runStartupMigrations` is imported at **`apps/api/src/index.ts:190`** and called at **`apps/api/src/index.ts:195`** (wrapped in `withStartupDbRetry`).

#### 9. `Project Structure` tree has wrong TypeScript SDK package name, two non-existent paths, and omits `apps/web` plus 12 of 18 packages (`CLAUDE.md:261-282`)
- **Stated & actual discrepancies:**
  - `CLAUDE.md:268`: `db/ # Drizzle schema + queries + seed` — `apps/api/src/db/seed.ts` **does not exist** (deleted in PR #79, as `CLAUDE.md:431` itself notes).
  - `CLAUDE.md:271`: `drizzle/ # Migration files (0001–0006+)` — `apps/api/drizzle/` **does not exist** (migrations live in `apps/api/src/startup-migrations/blocks/`, 109 block files).
  - `CLAUDE.md:263-272`: lists only `apps/api/` under `apps/` — omits **`apps/web/`**.
  - `CLAUDE.md:275`: `sdk-typescript/ # @strale/sdk (npm published)` — the actual npm package name in `packages/sdk-typescript/package.json` is **`straleio`** (v0.1.4), NOT `@strale/sdk`.
  - `CLAUDE.md:273-279`: lists 6 packages under `packages/` — the repo contains **18** directories in `packages/` (missing `ai-sdk-strale`, `cli`, `composio-strale`, `cursor-plugin`, `google-adk-strale`, `langchain`, `n8n-nodes-strale`, `openai-agents-strale`, `pydantic-ai-strale`, `skill`, `strale-capabilities`, `zapier-strale`). Also `packages/semantic-kernel-strale/package.json` has `"private": true`.

#### 10. Non-existent and wrong-prefix file paths in `CLAUDE.md` (`CLAUDE.md:398, 651, 658, 730, 743`)
- `handoff/from-chat/` (`CLAUDE.md:730, 743`, Quick & Full Session Checklists): **directory does not exist** in the repository.
- `scripts/commercial-brief.ts`, `src/lib/ceo-brief-lint.ts`, `scripts/check-ceo-brief.ts` (`CLAUDE.md:398`): missing the `apps/api/` prefix. Actual paths are `apps/api/scripts/commercial-brief.ts`, `apps/api/src/lib/ceo-brief-lint.ts`, and `apps/api/scripts/check-ceo-brief.ts`. Because a root `scripts/` directory exists, `scripts/commercial-brief.ts` and `scripts/check-ceo-brief.ts` point to nonexistent files.
- `db-retention.ts` (`CLAUDE.md:651, 658`): unqualified filename; lives at `apps/api/src/jobs/db-retention.ts` (distinct from `apps/api/src/lib/data-retention.ts` cited in `REVIEW.md:151`).

#### 11. Retired `npm run codex:check` is still described in present/future tense as active or pending retirement (`CLAUDE.md:49, 76, 83, 387, 392`; `AGENTS.md:279`)
- **Stated:**
  - `CLAUDE.md:49`: *"`npm run codex:check` enforces that against git"*
  - `CLAUDE.md:83`: *"The register and `codex:check` stay in place"* (followed on line 84 by a parenthetical noting DEC-20261024-A)
  - `CLAUDE.md:392`: *"Enforced against git by `npm run codex:check`."*
  - `AGENTS.md:279`: *"`codex:check` to be retired"*
- **Actual code:** `codex:check` has **already been completely removed** from root `package.json`, `.github/workflows/ci.yml`, and `scripts/` (no `codex*check*` file exists). Only the historical YAML register `docs/programs/codex-review-backlog.yaml` remains.

#### 12. Capability/solution category counts and KYB/Invoice Verify country & step counts are wrong (`CLAUDE.md:403, 414-418`)
- **Capability count & verticals (`CLAUDE.md:403`):**
  - Stated: *"290+ capabilities across 7 verticals (company-data, compliance, developer-tools, finance, data-processing, web-scraping, monitoring)"*.
  - Actual: **361** `manifests/*.yaml` files and **361** executor files (**329** non-`DEACTIVATED` manifests; `apps/api/src/capabilities/auto-register.ts:33+` lists 44 unique slugs in `DEACTIVATED`, 32 of which have manifests). Manifests span **22 distinct categories** (and `VALID_CATEGORIES` in `apps/api/src/lib/onboarding-gates.ts:216-223` lists **23**), including `data-extraction` (103 manifests) and `validation` (45). Even `risk-narrative-generate` at `CLAUDE.md:411` uses `agent-tooling`, which is absent from the 7 verticals listed 8 lines earlier.
- **Solutions & categories (`CLAUDE.md:403`):**
  - Stated: *"100+ bundled solutions across 6 categories"*.
  - Actual: `apps/api/src/db/solution-catalogue.ts` defines 47 solutions across **10 distinct categories** (`security-risk`, `web3`, `compliance-verification`, `data-research`, `sales-outreach`, `compliance`, `finance-banking`, `legal-regulatory`, `data-lookup`, `security`), plus 63 generated by `apps/api/scripts/seed-kyb-solutions.ts` (all `compliance-verification`) = 110 seeded solutions across **10 categories**, not 6.
- **KYB Essentials / KYB Complete / Invoice Verify (`CLAUDE.md:415-418`):**
  - Stated: `×20 countries`, listing `SE, NO, DK, FI, UK, DE, FR, NL, BE, AT, IE, ES, IT, CH, PL, PT, US, CA, AU, SG`, with `3-4 checks` (Essentials), `11-14 checks` (Complete), and `12-14 checks` (Invoice Verify).
  - Actual (`apps/api/scripts/seed-kyb-solutions.ts:54-62, 71-95, 240-595`): **21 countries** — **`HR` (Croatia)** and **`GR` (Greece)** were added, and **`SG` (Singapore)** was retired on 2026-04-21 (DEC-20260421-I). Step counts are `3-4 checks` (KYB Essentials, accurate), **`12-15 checks`** (KYB Complete — after `officer-pep-screen` was added for `no/uk/at/es/de/fr/gr`, lines 310-318), and **`12-15 checks`** (Invoice Verify — `fr/no/uk` run 15 checks).

#### 13. `CLAUDE.md:398` blurs daily-run status names with `production-authority.ts` symbol exports
- **Stated:** `CLAUDE.md:398`: *"Daily-run items carry one of three statuses — `SYSTEM_ACTING` ..., `FOUNDER_DECISION` ..., `AUTHORIZATION_UNAVAILABLE` ... These are names for shapes produced by `apps/api/src/lib/production-authority.ts` (DEC-20260822-B / PR #361), which the charter binds to by symbol; `charter-authorization-binding.test.ts` fails if the charter names a symbol that module does not export."*
- **Actual code:** `SYSTEM_ACTING`, `FOUNDER_DECISION`, and `AUTHORIZATION_UNAVAILABLE` are **not** exported by `apps/api/src/lib/production-authority.ts`. In `apps/api/src/lib/charter-authorization-binding.test.ts:97-99`, all three are explicitly listed in `NOT_MODULE_EXPORTS` (`// Our own status vocabulary — names for shapes, not symbols.`). The symbols the test binds `CHARTER.md` to are `AUTONOMOUS_PURPOSES`, `autonomousAuthority`, `requireFounderGrant`, `productionWriteUrl`, `FOUNDER_GRANT_PUBLIC_KEY_PEM`, and `assertCannotMintGrants` (lines `116-119`).

#### 14. `capability_health` compatibility view was already dropped by block `0141` (`CLAUDE.md:421`)
- **Stated:** `CLAUDE.md:421`: *"block 0134 (H7, 2026-10-29) renamed `capability_health` to `source_health`, leaving a `capability_health` view for builds deployed before it; a later block drops the view."*
- **Actual code:** `apps/api/src/startup-migrations/blocks/0141-drop-capability-health-compat-view.ts` is already registered in `BLOCKS` and executes `DROP VIEW capability_health` (line 80). `source_health` is now the only name.

#### 15. Root directory inventory ("Root contains exactly:") omits 8 tracked files (`CLAUDE.md:805`)
- **Stated:** `CLAUDE.md:805`: *"**Root contains exactly:** `README.md`, `CLAUDE.md`, `AGENTS.md` (+ `.agents/`, `.codex/`), `WORKTREES.md`, `REVIEW.md`, `LICENSE`; the monorepo build files (`package.json`, `package-lock.json`, `tsconfig.json`); and four MCP/package-registry discovery manifests ... `context7.json`, `glama.json`, `server.json`, `smithery.yaml`."*
- **Actual repository root:** Also contains 8 tracked top-level files not listed: `Dockerfile`, `.dockerignore`, `railway.json`, `.nvmrc`, `.env.example`, `.env.operator-write.template`, `.gitattributes`, `.gitignore` (plus 13 additional top-level directories: `.claude/`, `.githooks/`, `.github/`, `apps/`, `archive/`, `config/`, `design/`, `docs/`, `examples/`, `handoff/`, `manifests/`, `packages/`, `scripts/`).

#### 16. `npm run claims:check` scan surface is significantly wider than documented (`CLAUDE.md:150-152`, `AGENTS.md:94-97`)
- **Stated:** Both files state `npm run claims:check` *"scans README.md, package READMEs, manifest descriptions, and `platform-facts.ts` (plus, read-only, the sibling frontend's `llms.txt` when present)"*.
- **Actual code (`scripts/claims-lib.mjs:54-87`):** Also scans **`apps/web/src`** (the entire live website), the four root discovery manifests (`server.json`, `smithery.yaml`, `glama.json`, `context7.json`), `docs/claude-md-snippet.md`, `docs/api-quickstart.md`, `docs/x402-listing.md`, `docs/claude-connector.md`, `docs/claude-connector-listing.md`, MCP entry-point `server.json` files, `packages/mcp-server/src/tools.ts`, `packages/mcp-server/src/entry-points.ts`, `packages/semantic-kernel-strale/src/plugin.ts`, and `packages/composio-strale/composio_strale/toolkit.py`.

#### 17. `pre-commit` hook now auto-regenerates indexes instead of only refusing, and `REVIEW.md` Tier-2 Wallet surface omits two Stripe money-moving modules (`CLAUDE.md:209-210`, `AGENTS.md:153-154`, `CLAUDE.md:255`, `REVIEW.md:148`)
- **`pre-commit` behavior (`CLAUDE.md:209-210`, `AGENTS.md:153-154`):** Both state *"pre-commit refuses a commit on `main` and an inventory-target edit without `npm run context:generate`"*. In reality, `.githooks/pre-commit:6-7` runs `node scripts/handoff/regenerate-indexes.mjs` **first** — auto-regenerating and staging `archive/README.md`, `handoff/README.md`, and `docs/project/legacy-authority-inventory.json` when an inventory target is staged (only refusing if unstaged edits exist on those generated files or under partial-index commits) — before calling `handoff-check.mjs --mode pre-commit`.
- **Stripe payments & Tier-2 Wallet surface (`CLAUDE.md:255`, `REVIEW.md:148`):** `CLAUDE.md:255` says *"Payments: Stripe Checkout (wallet top-ups only, no Connect)"*, whereas `apps/api/src/lib/auto-topup.ts:473-479` also issues off-session `stripe.paymentIntents.create(..., off_session: true)` charges for saved-card auto top-ups. `REVIEW.md:148` ("Wallet and settlement" Tier-2 surface) omits both `apps/api/src/lib/auto-topup.ts` and `apps/api/src/lib/stripe-dispute.ts` (chargeback/refund credit clawback).

---

### Low Severity

#### 18. `.claude/wow-core.optout` is still committed even though WoW-Core hooks are wired (`CLAUDE.md:381`, `WORKTREES.md:105-106`)
- **Stated:** `CLAUDE.md:381` (DEC-20261024-A): *"`.claude/wow-core.optout` is retired when the profile lands."* `WORKTREES.md:105-106` states `.claude/settings.json` has `PostToolUse` *"next to the SessionStart and Stop hooks"*.
- **Actual code:** `.claude/settings.json:48-60` already wires a `PreToolUse` hook calling `.claude/scripts/wow-hook.mjs` (and `.claude/wow-core.comms` + `.claude/wow-core.comms-manifest.json` exist), yet `.claude/wow-core.optout` is still present in the repo, and `WORKTREES.md:105-106` omits `PreToolUse`.

#### 19. Open Flow version and token-promotion tense are stale (`CLAUDE.md:380, 382`; `AGENTS.md:280`)
- **Stated:** `CLAUDE.md:380` & `AGENTS.md:280` call the website direction *"Open Flow 0.2, Daylight"*; `CLAUDE.md:382` says *"production token promotion, i.e. the `design/tokens/active.json` swap, lands with the `apps/web` build"* (future tense).
- **Actual code:** `design/tokens/active.json` already has `surfaces.website` swapped to Open Flow (captured `2026-10-26`) and records subsequent refinements to **0.3** and **0.4** (`surfaces.website.meta.note`).

#### 20. `LESSONS.md` failure-family list stops at `F10` and marks `F5` "open now" (`CLAUDE.md:398`)
- **Stated:** `CLAUDE.md:398` enumerates `F1`–`F10` and states *"F1 (quality/failure attribution) and F5 (hollow tests) are both past threshold and their investigations are **open now**"*.
- **Actual file (`docs/company/LESSONS.md`):** Defines **12** families (`F1`–`F12`, including `F11` at line 1579 and `F12` at line 1637 — both cited by `REVIEW.md:53, 132` and `WORKTREES.md:70`). The headings marked `ROOT-CAUSE INVESTIGATION OPEN` are `F1` (line 68) and `F12` (line 1637), not `F5` (line 451).

#### 21. `DAILY-RUN.md` one-line-when-green wording is already present (`CLAUDE.md:398`)
- **Stated:** `CLAUDE.md:398`: *"effective once `docs/company/DAILY-RUN.md` is updated"*.
- **Actual file:** `docs/company/DAILY-RUN.md:340` already includes *"If nothing did, say so in one line."* (Note: whether Petter has formally confirmed item 4 of DEC-20261024-A is a governance record question, not verifiable from code alone.)

#### 22. `failed_requests` table summary in `DEC-20260225-P-c5d6` reflects Feb 2026 MVP shape (`CLAUDE.md:310`)
- **Stated:** `CLAUDE.md:310`: *"6th table — failed_requests (id, user_id, task, category, max_price_cents, created_at) logs every no_matching_capability response"*.
- **Actual code:** `apps/api/src/db/schema.ts` now defines **48** tables; `failed_requests` (`schema.ts:810-827`) also includes `ip_hash`, `failure_type`, `error_detail`, and `user_agent`. (Acceptable as a dated historical decision summary, provided readers do not treat it as current schema documentation.)

#### 23. Minor scope/ordering/heading inaccuracies (`CLAUDE.md:144-147, 153-154`, `AGENTS.md:88-91, 97-98`, `REVIEW.md:111`)
- `models:check` (`CLAUDE.md:146`, `AGENTS.md:90`): says it *"fails on a model-id literal anywhere else"*. Actually `apps/api/scripts/model-literals-lib.mjs:31` scans `apps/api/src` and `apps/api/scripts` only (not `packages/`, `apps/web/`, or root `scripts/`).
- CI ordering (`CLAUDE.md:153-154`, `AGENTS.md:97-98`): says `env:check`, `models:check`, and `claims:check` are *"wired into CI after `design:check` / `design:test`"*. Strictly true in ordering (`design:test` is at `.github/workflows/ci.yml:698`, `env:check` at `706`, `models:check` at `804`, `claims:check` at `812`), though 15+ unrelated checks now sit between `env:test` and `models:check`.
- `REVIEW.md:111`: cites heading `"Scoring Integrity (retired …)"` (ellipsis), whereas `CLAUDE.md:542` is `Scoring Integrity (retired with the SQS engine — DEC-20260503-B)`. All other heading pointers in `AGENTS.md` and `REVIEW.md` match `CLAUDE.md` verbatim or by exact prefix.

---

## Facts That Should Live in Code or Config Instead of Prose

Many of the bugs above exist because volatile code facts are duplicated by hand into `CLAUDE.md`, `AGENTS.md`, and `REVIEW.md`. The table below lists every category of prose fact that should instead be read from, generated by, or validated against code/config:

| Fact currently in prose | Where it drifted | Canonical code/config home | Recommended fix |
|---|---|---|---|
| Line numbers (`test-runner.ts line 117`, `index.ts:69`) | `CLAUDE.md:566, 706` | Symbol names in code (`runTests` piggyback filter, `runStartupMigrations` in `index.ts`) | Never put raw line numbers in instruction files; cite symbol names only (or assert the invariant in unit tests). |
| Capability count, category list, solution count, KYB country list & step counts | `CLAUDE.md:403, 414-418` | `GET /v1/platform/facts`, `manifests/*.yaml`, `VALID_CATEGORIES` (`onboarding-gates.ts:216`), `solution-catalogue.ts`, `seed-kyb-solutions.ts` | Remove static counts, vertical lists, country lists, and per-solution step counts from `CLAUDE.md`; point to `/v1/platform/facts` and the source modules (matching the rule `AGENTS.md:333` already states). |
| Minimal manifest required fields & YAML template | `CLAUDE.md:445-451, 500-540` | `validateManifest()` in `apps/api/src/lib/onboarding-gates.ts:467-609` | Generate the manifest template / required-fields list from a single schema (or add a CI test asserting the `CLAUDE.md` YAML snippet passes `validateManifest()`). |
| `Project Structure` tree & `packages/*` published names | `CLAUDE.md:261-282` | Workspace `package.json` + `packages/*/package.json` + `packages/*/pyproject.toml` | Replace the hand-maintained tree with a pointer to root `package.json` workspaces (or generate it in `context:generate`). |
| "Root contains exactly:" file list | `CLAUDE.md:805` | Repo root + a small allowlist check if root cleanliness is enforced | Either enforce root cleanliness via a CI script with an explicit allowlist config, or remove the brittle prose inventory. |
| Scanner target lists (`claims:check`, `env:check`, `models:check`, `check-shape-contracts.mjs`, `check-platform-facts-drift.ts`) | `CLAUDE.md:139-154, 826, 849`; `AGENTS.md:83-98` | `SCAN_TREES` (`env-lib.mjs`), `README_TARGETS` (`claims-lib.mjs`), `SCAN_ROOTS` (`model-literals-lib.mjs`), `CONTRACTS` (`check-shape-contracts.mjs`) | Point prose to the exported target constants / `--list` flags instead of duplicating file lists in markdown; fix `weekly-drift.yml` and `check-platform-facts-drift.ts` to target `apps/web`. |
| Boot-time migration behaviors (`scheduled_testing_eligible`, `capability_health` view) | `CLAUDE.md:421`, `REVIEW.md:151` | `apps/api/src/lib/startup-migrations.ledger.json` + block files `0066`, `0069`, `0132`, `0134`, `0141` | Point to the ledger / active block comments instead of restating mutable migration state in two root docs. |
| Active Decisions index in `AGENTS.md` | `AGENTS.md:275-295` (16 behind `CLAUDE.md`) | `CLAUDE.md` (until M4 cutover) or structured decision records | Stop maintaining a second hand-edited subset of DEC IDs in `AGENTS.md`; either generate it from `CLAUDE.md` or link directly to `CLAUDE.md` -> "Active Decisions". |
| Tier-2 review file list (`REVIEW.md:146-155`) | `REVIEW.md:148` missed `auto-topup.ts` and `stripe-dispute.ts` | Pattern/directory-based ownership or a CI check validating paths in `REVIEW.md` | Use directory/glob conventions (e.g. `stripe*.ts`, `wallet*.ts`, `auto-topup.ts`) and add a lightweight CI check confirming every path cited in `REVIEW.md` resolves. |
| CI check ordering ("wired into CI after X") | `CLAUDE.md:153-154, 176`; `AGENTS.md:97-98, 120` | `.github/workflows/ci.yml` | State *that* a check runs in CI, not its relative position next to another step. |
| Open/closed investigation state of `LESSONS.md` families | `CLAUDE.md:398` | `docs/company/LESSONS.md` | Never mirror live open/closed investigation counts or states in `CLAUDE.md` (already established for counts on the same line, not applied to family list or open status). |

---

## Verified-Accurate Concrete Facts (Summary)

The following concrete claims across the four files were verified directly against `d05a24f` and match the repository:

- **Core npm scripts exist and match (`package.json`):** `programs:check`, `research:check`, `design:check`, `design:test`, `design:web-tokens`, `env:check`, `env:example`, `models:check`, `claims:check`, `receipts:check`, `receipt`, `migrations:check`, `docs:test`, `archive:index`, `archive:index:test`, `handoff:orient`, `handoff:check`, `hooks:install`, `prepare` (runs `install-hooks.mjs`), `context:generate`, `refdata:check`.
- **CI wiring verified (`.github/workflows/ci.yml`):** `check-ceo-brief.ts` (`ci.yml:550`), `check-no-committed-secrets.mjs` (`ci.yml:557`), `check-pii.mjs` (`ci.yml:606`), `check-framework-packages.mjs` (`ci.yml:519`), `check-shape-contracts.mjs` (`ci.yml:643`), `refdata:check` (`ci.yml:724`), `receipts:check` (`ci.yml:845`) & `migrations:check` (`ci.yml:856`) immediately after `archive:index:test` (`ci.yml:836`). `.github/workflows/stale-branches.yml`, `release-npm.yml`, `release-pypi.yml` all exist.
- **Hooks & `WORKTREES.md` claims verified:** `scripts/handoff/baseline.json` has `knownWorktrees: []` and `knownBranches: []` (`WORKTREES.md:24`); `staleWorktreeHours: 48` (`scripts/handoff/handoff-check.mjs:90`); `MAX_BLOCKS = 6` six-block escape in `.claude/hooks/handoff-stop.mjs:14`; `.codex/hooks.json` wires `SessionStart` + `Stop`; `scripts/handoff/codex-notify.mjs:61` writes `.claude/state/handoff/last-codex.json`; `.githooks/pre-merge-commit:8` runs `regenerate-indexes.mjs --merge` (exits 1 after staging); `.githooks/pre-push:4` runs `handoff-check.mjs --mode pre-push`; `scripts/guard-tree-integrity.mjs` is wired as `PostToolUse`/`Bash` in `.claude/settings.json:37-46`; detached trunk at `origin/main` accepted as idle (`handoff-check.mjs:296`).
- **Models & registers verified:** `apps/api/src/lib/models.ts` defines `capability_default` (`claude-haiku-4-5-20251001`), `capability_reasoning` (`claude-sonnet-4-6`), `search_rank` (`claude-haiku-5-5`, DEC-20261026-A), and `digest` (`claude-sonnet-4-6`); `scripts/env-lib.mjs:36` scans the exact four trees (`apps/api/src`, `apps/api/scripts`, `packages`, `scripts`) and writes `.env.example` + `apps/api/.env.example`; `scripts/receipts-lib.mjs:28, 35` uses `archive/receipts/receipt.schema.json` and `HANDOFF_WARN_FROM = "2026-09-02"`; `apps/api/scripts/check-migration-ledger.mjs` checks hashes, `columns_written`, and `known_overlaps`; `config/reference-data.yaml` + `scripts/reference-data-lib.mjs` enforce `*_AS_OF` constants.
- **Capabilities, free tier, pricing, limits & routes verified:**
  - Free-tier manifests (`is_free_tier: true`): exact 11 slugs match `CLAUDE.md:423`; `STATIC_FACTS.free_tier_monthly_limit = 300` (`apps/api/src/lib/platform-facts.ts:47`), `GET /v1/platform/facts` cached 5 min (`apps/api/src/routes/platform-facts.ts:29, 64`).
  - Four named capabilities (`CLAUDE.md:409-412`): `pep-check` (€0.05, compliance, `DILISENSE_API_KEY`), `adverse-media-check` (€0.20, compliance, `DILISENSE_API_KEY` + `SERPER_API_KEY`, `risk_level_thresholds`), `risk-narrative-generate` (€0.05, agent-tooling, `ANTHROPIC_API_KEY`, `MODELS.capability_reasoning`), `au-company-data` (€0.05, company-data, `ABN_LOOKUP_GUID`) all match.
  - `DEC-10` trial credit = 200 cents (`apps/api/src/lib/trial-eligibility.ts:56`), `DEC-13` `invoice-extract` = 50 cents (`manifests/invoice-extract.yaml:10`), `DEC-21` `POST /v1/do` rate limit = 10 req/sec (`apps/api/src/routes/do.ts:205`) + default `max_spend_per_hour_cents` = 10000 (`apps/api/src/db/schema.ts:42-44`).
  - `DEC-20261029-A` log sink: `apps/api/src/lib/log-sink.ts:37-44` reads `BETTERSTACK_SOURCE_TOKEN` and `BETTERSTACK_INGEST_HOST`, `@logtail/pino` removed from all `package.json` files, `STATIC_FACTS.log_sink` disclosed (`platform-facts.ts:80-86`).
  - `DEC-20261219-A` MCP `strale_search`: returns `price_cents` (`0` for free-tier) across MCP entry points (`packages/mcp-server/src/tools.ts:741-762, 1239`).
  - `DEC-20261220-A` commercial metrics: `DiscreteWeek.cashCents` and `cashShareSegments` exist in `apps/api/src/lib/metrics/commercial.ts:93, 269-278`.
  - `DEC-20260822-A` CEO brief linter: `WORD_BUDGET = { soft: 600, hard: 900 }` and 5 `REQUIRED_SECTIONS` in `apps/api/src/lib/ceo-brief-lint.ts:29-37`.
  - SQS retirement: `apps/api/src/lib/sqs.ts`, `sqs_daily_snapshot`, `qp_score`/`rp_score`/`matrix_sqs`/`matrix_sqs_raw`, `/v1/quality/:slug` (`app.ts:580`), and `min_sqs` (`routes/do.ts:270, 697`) are all gone from runtime code (only stale comments mentioning `EXTERNAL_SERVICE_PATTERNS` at `self-heal-check.ts:425` and `isExternalServiceFailure` at `trust-helpers.ts:371` remain).
  - Onboarding scripts & flags: `apps/api/scripts/onboard.ts` supports all 6 documented flags (`--manifest`, `--dry-run`, `--backfill`, `--discover`, `--fix`, `--strict`) and generates all 5 documented test types (`onboarding-pipeline.ts:1380-1448`); `validate-capability.ts --slug`, `checkReadiness(slug)` (`capability-readiness.ts:117`), `smoke-test.ts --slug`, `dependency-manifest.ts` `skipAuth: true`, `recordPiggybackResult()`, `vendor-terms.data.json` `written_permission` / `reopen_only_if`, `codex-review-backlog.yaml` (36 rows, 23 high / 13 medium, all `waived` by `petter`, `review_by: "2026-09-07"`), `.claude/cloud.json` (`crossTool`, `codexEnv`), `.claude/scripts/cloud-setup.sh`, `apps/web/src/assets/illustrations/provenance.json`, and all 4 skill paths under `.claude/skills/` and `.agents/skills/` exist and match.

---

## Scope & Caveats

1. **Static repository verification only:** Checked against a fresh shallow clone (`--depth 1`) of `origin/main` at `d05a24f`. No production database, live Railway environment, Notion workspace, or external APIs were queried; therefore live DB row states (e.g., which `solutions` rows have `is_active = true`, Railway project/service IDs, Notion page IDs/contents, and whether `BETTERSTACK_*` vars are set in Railway) were not independently verified.
2. **External repo not cloned:** Claims about `strale-frontend` internals (`strale-frontend/src/lib/api.contract.test.ts`, `strale-frontend/scripts/generate-sitemap.ts`, `strale-frontend/src/hooks/use-platform-facts.ts`) were checked only for whether *this* repository's scripts still target `strale-frontend` vs `apps/web`.
3. **Historical decision entries:** Dated MVP and archived decisions in `CLAUDE.md` (e.g., Feb–Mar 2026 DEC records) intentionally preserve historical rationale; only discrepancies that mislead a current reader about current code/config were flagged above.
