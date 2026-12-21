# GitHub Actions CI Audit — Security, Redundancy, and Speed

- **Date:** 2026-12-22 (audited on 2026-12-21 ~15:00 CET against `strale-io/strale` `main`)
- **Scope:** All 16 workflow files in `.github/workflows/`, `.github/scripts/onboard-capability.mjs`, root and workspace `package.json` files, `Dockerfile`, and the CI/drift scripts they invoke.
- **Repository visibility (verified via GitHub API):** `public` (`default_workflow_permissions: "read"`). Every workflow log, uploaded artifact, and auto-opened GitHub issue is publicly readable.
- **Baseline measurements:** Pull from live GitHub Actions run `50806664632` (green push to `main`, 2026-12-21 14:03–14:22 CET: **19m 30s** wall-clock, ~**28m 20s** total runner time) and run `50817180856` (docs-only PR, 2026-12-21 15:01–15:04 CET).

## Summary

Strale's CI suite has strong engineering discipline around merge-queue safety, disposable-DB guards, and PyPI OIDC isolation, but three classes of problems make it riskier and far slower than it needs to be:

1. **Security & public-log leakage (highest severity):**
   - `release-npm.yml` holds `id-token: write` (npm publish authority) across unpinned actions, mutable `npm@^11.5.1`, `npm ci` lifecycle scripts, builds, tests, and dry runs, with no `main`-branch ancestry gate.
   - `weekly-drift.yml` pipes raw `postgres.js` errors from `apps/api/scripts/check-output-schema.ts` (using `secrets.DATABASE_URL`, with no TLS/read-only/timeout guard) directly into public logs and a **public GitHub issue**.
   - **43 of 54** `uses:` references across **13 of 16** workflows use mutable major-version tags (including third-party `docker/setup-buildx-action@v3` and `docker/build-push-action@v6`, plus `actions/*` inside secret- and OIDC-bearing workflows).
   - Three workflows (`ci.yml`, `audit-shape-contract.yml`, `coverage-matrix-validation.yml`) omit `permissions:` blocks entirely; `deploy-verify.yml` grants `issues: write` to its read-only `classify` job; `stale-branches.yml` evaluates a free-text `workflow_dispatch` input inside bash arithmetic expansion `$(( ... ))`.
2. **Broken & redundant gates:**
   - `weekly-drift.yml` sets `STRALE_FRONTEND_PATH: /tmp/__missing__`, which now causes `check-shape-contracts.mjs` to exit `1` unconditionally on every weekly run (verified locally).
   - `npm run gates:test` re-runs all 12+ gated static scanners plus `zapier-strale` and `guard-production-write-access.mjs` on **every PR, including docs-only PRs**.
   - `npm ci` runs **4–6 times** per full CI run (~212s combined), `packages/mcp-server` builds up to **4 times**, and `check-shape-contracts.mjs` runs across **3 separate workflows**.
3. **Avoidable wall-clock latency (~19m 30s -> ~5–6m achievable):**
   - `check` (`15m 43s`) waits for `image-boot-smoke` (`3m 16s`) to finish before starting, even though it uses nothing from it.
   - Inside `check`, 84 steps run serially on one runner, including `test:code` (`8m 20s`, unsharded), `context:test` (`99s`, re-compiling Ajv schemas per call), and `receipts:check` (`70s`, spawning ~1,137 `git` processes across 379 receipts).
   - `web` (`6m 43s`, of which `5m 10s` is a non-blocking live Playwright review) and `langchain-strale` (2 Python runners, uncached `pip`) run on every non-docs PR even when neither surface was touched.
   - `ci.yml` has no `concurrency:` group to cancel superseded PR runs and no `timeout-minutes` on its longest jobs.

---

## Findings (Ranked Most Serious First)

### 1. [CRITICAL] `release-npm.yml` exposes `id-token: write` to `npm ci`, mutable installs, builds, tests, and non-`main` refs

- **Files & lines:**
  - `.github/workflows/release-npm.yml:44-54` (`publish` job holds `id-token: write` from step 1, uses unpinned `actions/checkout@v4` with default `persist-credentials: true`)
  - `.github/workflows/release-npm.yml:68,78,104` (unpinned `actions/setup-node@v4`, floating `npm install -g npm@^11.5.1`, and `npm ci` executing package lifecycle scripts while holding `id-token: write`)
  - `.github/workflows/release-npm.yml:111,118,131,141` (builds, typecheck, and tests all run in the same `id-token: write` job)
  - `.github/workflows/release-npm.yml:186` (even when `workflow_dispatch` runs with `dry_run: true`, the job still requests `id-token: write` and enters `environment: npm-release`)
  - Contrast with `.github/workflows/release-pypi.yml:49-182` (correctly isolates `build` without OIDC from `publish` with `id-token: write`, pins every action to a 40-char SHA, sets `persist-credentials: false`, and enforces `main` ancestry at lines `64-76`).
- **Risk (High confidence):** Any compromised npm dependency lifecycle script during `npm ci`, tampered `npm@^11.5.1` release, or retargeted action tag running inside `publish` has direct access to `ACTIONS_ID_TOKEN_REQUEST_TOKEN` and can mint an npm OIDC publish token on its own—even during a dry run. Unlike `release-pypi.yml:64-76`, `publish-mcp-registry.yml:34`, `publish-mcp-entry-points.yml:38`, and `onboard-capability.yml:29`, `release-npm.yml` also has no `main`-ancestry check, relying solely on GitHub's out-of-repo `npm-release` environment rules (which cannot be verified from repository files).
- **Fix:** Split `release-npm.yml` into `build` (no `id-token: write`, no `environment`, enforces `git merge-base --is-ancestor "$GITHUB_SHA" origin/main`, runs `npm ci`, build, typecheck, test, `npm pack`, uploads `.tgz` artifact) and `publish` (`needs: build`, `environment: npm-release`, `id-token: write`, downloads the `.tgz`, runs `npm publish <tarball>` only—no `npm ci`, no repo checkout needed). Keep the exact workflow filename and `npm-release` environment name so npmjs.com trusted-publisher config does not break. Pin `npm` to an exact version (`npm@11.x.y`) and pin all actions to SHAs with `persist-credentials: false`.

---

### 2. [HIGH] `weekly-drift.yml` + `check-output-schema.ts` can leak production DB connection metadata into public logs and a public GitHub issue

- **Files & lines:**
  - `.github/workflows/weekly-drift.yml:201-209` (passes `DATABASE_URL: ${{ secrets.DATABASE_URL }}`, runs `npx tsx scripts/check-output-schema.ts 2>&1 | tee /tmp/output-schema.txt`)
  - `.github/workflows/weekly-drift.yml:284-299,319-349` (prints `/tmp/output-schema.txt` to public Actions logs and posts it verbatim into a public GitHub issue)
  - `apps/api/scripts/check-output-schema.ts:8,40` (`const sql = postgres(process.env.DATABASE_URL!)` with no `ssl: "require"`, no `default_transaction_read_only: true`, no `statement_timeout`, and `main().catch((e) => { console.error(e); process.exit(1); })`)
  - Contrast with sibling `apps/api/scripts/check-audit-trail-readability.mjs:14-18,49-57,101-106` (explicitly withholds `postgres.js` error messages because they embed DB host:port and username into the public issue, enforces `ssl: "require"` and `statement_timeout: "300s"`).
  - Related minor exposure: `.github/workflows/weekly-drift.yml:96-104` + `apps/api/scripts/check-vendor-roster-drift.ts:179-180,364` prints raw Notion API error bodies (`Notion API ${res.status}: ${text}`) to the public issue; the script's own header (lines `64-66`) notes Notion 404 responses embed the Notion integration ID.
- **Risk (High confidence):** GitHub Actions masks exact string matches of `secrets.DATABASE_URL`, **not** substrings (host, port, username, database name, or URL-decoded fragments) embedded in `postgres.js` connection/auth error objects. On any DB auth/network error, `check-output-schema.ts:40` dumps the raw error into a public GitHub issue. In addition, connecting without `default_transaction_read_only: true` or `ssl: "require"` is weaker than `apps/api/scripts/sweep-manifest-drift.ts:21`.
- **Fix:** Copy the `postgres()` options (`max: 1, ssl: "require", connect_timeout: 30, connection: { default_transaction_read_only: true, statement_timeout: "60s" }`) and sanitized error handling (`err?.code` only, never raw `err` / `err.message`) from `check-audit-trail-readability.mjs` into `check-output-schema.ts`. Similarly, log only HTTP status + Notion error `code` (not raw response body) in `check-vendor-roster-drift.ts:179-180`.

---

### 3. [HIGH] 43 of 54 action references (across 13 of 16 workflows) are unpinned mutable tags

- **Files & lines:**
  - **Third-party (non-`actions/*`) unpinned tags (2 references):**
    - `.github/workflows/ci.yml:331` — `docker/setup-buildx-action@v3`
    - `.github/workflows/ci.yml:336` — `docker/build-push-action@v6`
  - **GitHub-owned (`actions/*`) unpinned tags (41 references across 13 workflows):**
    - `actions/checkout@v4` (21): `audit-shape-contract.yml:23`, `ci.yml:65,114,139,236,325,423,901`, `coverage-matrix-validation.yml:24`, `deploy-verify.yml:19,40`, `m3-digest-shadow.yml:29`, `package-contract.yml:17`, `production-watch.yml:17`, `publish-mcp-entry-points.yml:48`, `publish-mcp-registry.yml:48`, `release-npm.yml:54`, `scheduled-retry.yml:22`, `stale-branches.yml:31`, `weekly-drift.yml:33,108`
    - `actions/setup-node@v4` (11): `audit-shape-contract.yml:25`, `ci.yml:159,237,326,428,902`, `coverage-matrix-validation.yml:25`, `m3-digest-shadow.yml:30`, `package-contract.yml:18`, `release-npm.yml:68`, `weekly-drift.yml:34`
    - `actions/github-script@v7` (6): `deploy-verify.yml:24,42`, `package-contract.yml:24`, `production-watch.yml:19`, `scheduled-retry.yml:25`, `weekly-drift.yml:321`
    - `actions/setup-python@v5` (2): `ci.yml:115,178`
    - `actions/upload-artifact@v4` (1): `ci.yml:926`
  - **Already SHA-pinned (11 references across 4 workflows):** `onboard-capability.yml:34,46`, `release-pypi.yml:57,78,149,173,179,190,196`, `publish-mcp-entry-points.yml:100` (`sigstore/cosign-installer`), `publish-mcp-registry.yml:94` (`sigstore/cosign-installer`). `web-daily-rebuild.yml` uses no external actions.
- **Risk (High confidence):** Mutable major tags can be retargeted upstream without a PR in this repo. The highest-impact exposures are the secret- and privilege-bearing workflows: `release-npm.yml` (`id-token: write`), `publish-mcp-registry.yml` and `publish-mcp-entry-points.yml` (`id-token: write`), `weekly-drift.yml` (`DATABASE_URL`, `NOTION_TOKEN`, `FRONTEND_READ_PAT`, `issues: write`), `m3-digest-shadow.yml` (`NOTION_TOKEN`), and `scheduled-retry.yml` (`actions: write`). Additionally, live logs from run `49453316575` already warn: `Node.js 20 is deprecated. The following actions target Node.js 20 but are being forced to run on Node.js 24: actions/checkout@v4, actions/github-script@v7, actions/setup-node@v4.`
- **Fix (watch the `retry.mjs` gotcha!):** Pin all 43 references to full 40-char commit SHAs (on Node-24-compatible versions) with `# vX.Y.Z` comments, and add `persist-credentials: false` to every `actions/checkout` that does not push (23 of 26 checkouts currently leave `GITHUB_TOKEN` in `.git/config`).
  - **Important side-effect caught:** `scripts/production-watch/retry.mjs:3` matches failed preparation steps with `Run actions\/checkout@v\d+` and `Run actions\/setup-node@v\d+`. Pinning to a SHA without an explicit `name: Checkout` / `name: Setup Node` (or extending that regex to accept `@[0-9a-f]{40}`) will silently stop `scheduled-retry.yml` from retrying checkout/setup-node flakes.

---

### 4. [HIGH] `weekly-drift.yml` currently breaks every week on `audit-record-shape` due to stale `STRALE_FRONTEND_PATH`

- **Files & lines:**
  - `.github/workflows/weekly-drift.yml:31` (job-level env sets `STRALE_FRONTEND_PATH: /tmp/__missing__`)
  - `.github/workflows/weekly-drift.yml:125-131` (runs `node apps/api/scripts/check-shape-contracts.mjs` with that job env)
  - `apps/api/scripts/check-shape-contracts.mjs:41-43,91-98` (reads `process.env.STRALE_FRONTEND_PATH` if set; exits `1` when `/tmp/__missing__/src/lib/audit-record.ts` does not exist)
  - Also `.github/workflows/weekly-drift.yml:59-65` (`facts-drift`) runs **before** `strale-frontend` is checked out at lines `108-123` and with `STRALE_FRONTEND_PATH: /tmp/__missing__`, so `check-platform-facts-drift.ts` skips frontend checks even though the workflow pays to check out `strale-frontend` with `FRONTEND_READ_PAT` 45 lines later.
- **Verification (High confidence):** Running `STRALE_FRONTEND_PATH=/tmp/__missing__ node apps/api/scripts/check-shape-contracts.mjs` against current `main` exited `1` with: `Shape-contract check cannot run: .../tmp/__missing__/src/lib/audit-record.ts does not exist (contract AuditRecord).` (In the last scheduled run on 2026-12-15, `49453316575`, `check-shape-contracts.mjs` was an older version that still checked only `AuditRecord` and skipped missing paths; the fail-closed change landed afterward.)
- **Fix:** Remove `audit-record-shape` from `weekly-drift.yml` altogether (plus its entry in `config/scheduled-mechanisms.yaml:112-125`), because `check-shape-contracts.mjs` already runs unconditionally on every PR and push to `main` in `ci.yml:643`. If `facts-drift` is still meant to check legacy `strale-frontend`, move `facts-drift` after the `strale-frontend` checkout and pass `STRALE_FRONTEND_PATH: strale-frontend` at the step level only; otherwise remove the stale `STRALE_FRONTEND_PATH: /tmp/__missing__` job env.

---

### 5. [MEDIUM] Missing or over-broad `permissions:` blocks across 5 workflows

- **Files & lines:**
  - **No `permissions:` block at all (3 workflows):**
    - `.github/workflows/ci.yml` (runs on `pull_request`, `push`, `merge_group`)
    - `.github/workflows/audit-shape-contract.yml` (runs on `pull_request`)
    - `.github/workflows/coverage-matrix-validation.yml` (runs on `pull_request`, `push`)
    - *Nuance (verified via GitHub API):* Repo `default_workflow_permissions` is currently `"read"`, which mitigates write risk today. However, default `"read"` still grants read across **all** scopes (`actions`, `checks`, `contents`, `deployments`, `issues`, `metadata`, `packages`, `pull-requests`, `security-events`, `statuses`) rather than `contents: read` only, and silently becomes read-write if the repo/org default ever changes or in a fork.
  - **Workflow-level write permission inherited by a read-only job:**
    - `.github/workflows/deploy-verify.yml:9-12` declares `issues: write` and `statuses: read` at the workflow level, so `jobs.classify` (`lines 14-33`, which only runs `git diff` and `classify.mjs`) unnecessarily receives `issues: write`.
  - **Job-level `id-token: write` held across untrusted/preflight steps:**
    - `.github/workflows/release-npm.yml:50-52` (covered in Finding 1).
    - `.github/workflows/publish-mcp-registry.yml:39-42` and `.github/workflows/publish-mcp-entry-points.yml:40-42` hold `id-token: write` during the preflight `plan` and binary download steps (lower risk than `release-npm.yml` because they do not run `npm ci` and verify `mcp-publisher` via `cosign`, though separating `plan` from `publish` or at minimum pinning `actions/checkout` with `persist-credentials: false` tightens the boundary).
- **Fix:** Add explicit top-level `permissions: { contents: read }` to `ci.yml`, `audit-shape-contract.yml`, and `coverage-matrix-validation.yml`. In `deploy-verify.yml`, set top-level `permissions: { contents: read }` and move `issues: write` + `statuses: read` down to `jobs.verify`.

---

### 6. [MEDIUM] Bash arithmetic injection in `stale-branches.yml`, plus minor secret-handling & expression hygiene gaps

- **Files & lines:**
  - **Bash arithmetic injection:** `.github/workflows/stale-branches.yml:17-20,38,42` — `max_age_days` is an untyped string `workflow_dispatch` input passed via `MAX_AGE_DAYS: ${{ github.event.inputs.max_age_days || '7' }}` into `limit=$(( MAX_AGE_DAYS * 86400 ))`. Bash evaluates arbitrary expressions—including `$(cmd)` inside array subscripts like `a[$(id)]`—inside `$(( ... ))`. Practical severity is bounded because `workflow_dispatch` requires repository write access and the token has `contents: read`, `issues: write`, `pull-requests: read` (no secrets). Also line `51` (`grep -qx "$branch"`) treats branch names as regexes rather than fixed strings (`grep -Fxq -- "$branch"`).
  - **Bearer secret in process argv:** `.github/scripts/onboard-capability.mjs:202-203,213` passes `Authorization: Bearer ${env.ONBOARDING_RUN_SECRET}` in `curl`'s command-line arguments (`execFileSync("curl", args)`), exposing the secret in `/proc/<pid>/cmdline` while `curl` runs. (Error text is properly replaced at lines `217-221`, so it does not print to logs; passing `--config -` via stdin avoids argv exposure cleanly.)
  - **Unchecked `curl --show-error` with secret URL:** `.github/workflows/web-daily-rebuild.yml:43-45` passes `-X POST "$HOOK"` with `--show-error` where `HOOK` is `secrets.CF_PAGES_DEPLOY_HOOK`. GitHub masks exact matches of `HOOK`, and the workflow validates the prefix at lines `39-42` and sets `permissions: {}` (good!), but redirecting stderr or sanitizing errors guarantees a partial/URL-encoded hook cannot leak on transport errors.
  - **Direct `${{ ... }}` interpolation in `run:` blocks:** `ci.yml:75,76,82,83,118,147,150,151,486`, `publish-mcp-entry-points.yml:124`, `release-npm.yml:84,87,197`, `weekly-drift.yml:302-311`. **Verified safe against PR-triggered script injection today:** none of these interpolate attacker-controlled free text (`pull_request.title`, `head_ref`, `comment.body`); all are SHAs, event names, `type: choice` inputs, or numeric exit codes. Still worth routing through `env:` for consistency with `release-pypi.yml`.
  - **Public artifact caveat (`onboard-capability.yml:44-51`):** Uploads `onboarding-results/*.json` for 14 days on a public repo. `.github/scripts/onboard-capability.mjs` does not write `ONBOARDING_RUN_SECRET` into those files, but safety depends on `/v1/internal/onboarding/run` never echoing upstream API keys or auth headers in its JSON response (not verified in this audit).
- **Fix:** Validate `[[ "$MAX_AGE_DAYS" =~ ^[0-9]+$ ]] || exit 1` in `stale-branches.yml:41` and switch line `51` to `grep -Fxq -- "$branch"`. Pass `Authorization` via `curl --config -` stdin in `.github/scripts/onboard-capability.mjs`.

---

### 7. [HIGH — SPEED] `check` (`15m 43s`) is serialized behind `image-boot-smoke` (`3m 16s`) and runs 84 steps serially on one runner

- **Files & lines:**
  - `.github/workflows/ci.yml:389-395` (`check` has `needs: [classify, image-boot-smoke]`)
  - `.github/workflows/ci.yml:406-883` (84 steps executed strictly sequentially in a single `check` job)
  - `package.json:17` (`npm run typecheck` chains 7 `tsc --noEmit` commands serially with `&&`)
- **Measured impact (run `50806664632`, `main` push):**
  - `image-boot-smoke`: `196s` (`14:03:48 -> 14:07:04 CET`)
  - `check`: started only at `14:07:12 CET` and ran for **`943s` (`15m 43s`)**, putting total wall-clock at **`19m 30s`**.
  - Inside `check`: `npm ci` (`63s`) -> `typecheck` (`39s`) -> `check-test-typecheck` (`25s`) -> linters & 4 package tests (~`36s`) -> register checks/tests (`~220s`, led by `receipts:check` `70s`, `context:test` `99s`, `gates:test` `13s`) -> `test:code` (`500s` = `8m 20s`) -> `test:docs` (`32s`).
  - `check` uses **zero** artifacts or outputs from `image-boot-smoke`; the dependency exists solely so branch protection only requires one check name (`check`, enforced by `scripts/ci/boot-workflow.test.mjs:7-30`).
- **Fix:** Run `image-boot-smoke`, `typecheck-and-lint`, `registers`, and a 3-shard `api-unit` matrix (`vitest run --project code --shard=1/3..3/3`) **in parallel** immediately after `classify`, and keep `check` as a thin ~3-second aggregator job (`needs: [...]`, `if: ${{ !cancelled() }}`) that preserves branch protection's exact required check name. Cuts critical-path wall-clock from **19m 30s -> ~5–6m**.

---

### 8. [HIGH — SPEED & REDUNDANCY] Two register scripts cost 169s on EVERY PR (including docs-only PRs) due to O(N) subprocesses and repeated Ajv compilation

- **Files & lines:**
  - **`npm run receipts:check` — measured `70s` on every PR (`ci.yml:845`):**
    - `scripts/receipts-lib.mjs:147-186` (`findMutatedReceipts`) loops over all **379** files in `archive/receipts/*.json` and runs **3 synchronous `execFileSync("git", ...)` calls per file** (`git log --diff-filter=A --follow`, `git rev-parse <intro>:<path>`, `git rev-parse HEAD:<path>`) = **~1,137 `git` subprocesses** per CI run, growing linearly forever as receipts accumulate.
    - `scripts/receipts-lib.mjs:85-90` (`validateReceiptSchema`) instantiates `new Ajv2020(...)` and calls `ajv.compile(schema)` **379 times** (once per receipt).
  - **`npm run context:test` — measured `99s` on every PR (`ci.yml:870`, `package.json:23`):**
    - `scripts/m2-closure-register-lib.mjs:488-489` (`validateClosureRegister`) and `1169-1170` (`validatePrivateProjection`) instantiate `new Ajv2020(...)` and call `ajv.compile(...)` on **every single call** across all **74 tests** in `scripts/m2-closure-register.test.mjs` (plus `base()` re-parses the YAML file from disk repeatedly).
    - Also duplicates `npm run context:check` (`ci.yml:869`, `5s`), because `scripts/check-project-context.test.mjs:544-546` calls `runChecks(process.cwd())` and `scripts/m2-closure-register.test.mjs:93-95` calls `checkClosureRegister(root)` again on the live repo.
- **Fix:**
  - Replace the 379-file `git` loop in `scripts/receipts-lib.mjs` with one `git log --diff-filter=AM --raw --no-abbrev --format="COMMIT %H" -- archive/receipts/` pass + one `git ls-tree HEAD -- archive/receipts/`, and compile the Ajv receipt schema once outside the loop (**70s -> <1s**).
  - Memoize compiled Ajv validators in a `WeakMap` keyed by `schema` in `scripts/m2-closure-register-lib.mjs` and clone an already-parsed `base` register in `scripts/m2-closure-register.test.mjs` (expected **99s -> ~5–10s**; moderate confidence on exact speedup until timed).
  - Optionally gate the `*:test` meta-tests (which test checker code, not repo data) to PRs touching `scripts/` or the relevant register, while keeping all `*:check` steps unconditional on every PR and all `*:test` unconditional on `main` and `merge_group`.

---

### 9. [MEDIUM — SPEED & PATH FILTERS] `web` (`6m 43s`), `langchain-strale` (`46s`), `integration-db` (`3m 20s`), and `image-boot-smoke` (`3m 16s`) run on unrelated PRs; `web` blocks on a 5m 10s non-blocking live review

- **Files & lines:**
  - `.github/workflows/ci.yml:893-930` (`web` gated only on `docs_only == 'false'`, runs on API-only and Python-only PRs)
  - `.github/workflows/ci.yml:917-924` (`Live build and review` is `continue-on-error: true`, takes **`310s` (`5m 10s`)** of the `403s` `web` job, running 40 sequential Playwright+axe-core page loads in `apps/web/scripts/review.mjs:63-93`, while all blocking web checks finish in `93s`)
  - `.github/workflows/ci.yml:914` (`npx playwright install --with-deps chromium`, `16s`, no Chromium binary cache)
  - `.github/workflows/ci.yml:100-120` (`langchain-strale` 2-job Python matrix gated only on `docs_only == 'false'`, no `pip` cache)
  - `.github/workflows/ci.yml:178-189` (`packages` Python loop, `32s`, no `pip` cache)
  - `.github/workflows/ci.yml:211-303,304-388` (`integration-db` and `image-boot-smoke` gated only on `docs_only == 'false'`, so a `web`-only or `packages/sdk-python`-only PR pays `~6.5` runner minutes of Postgres + Docker image smoke)
  - `.github/workflows/ci.yml:522-535` (4 workspace package tests—`zapier-strale`, `n8n-nodes-strale`, `ai-sdk-strale`, `cli`—live inside `check` with no `packages/` path filter, while 6 other packages live in `packages` with a `packages/` filter, and `langchain-strale` lives in a third unfiltered job).
- **Fix:**
  - Expand `scripts/production-watch/classify.mjs` (already invoked by `classify` in `ci.yml:91`) to emit path flags: `docs_only`, `briefs_changed`, `api_changed`, `web_changed`, `packages_changed`, `langchain_py_changed` (all `true` on `push` to `main` and `merge_group`).
  - Gate `web` on `web_changed == 'true'` (`apps/web/**`, `manifests/**`, `apps/api/src/routes/audit.ts`, `apps/api/src/lib/platform-facts.ts`, `.github/workflows/ci.yml`), and move `Live build and review` out of the blocking `web` job into a separate non-blocking job (or run its 40 checks with 4 concurrent contexts in `review.mjs`).
  - Gate `integration-db` and `image-boot-smoke` on `api_changed == 'true'` (`apps/api/**`, `packages/mcp-server/**`, `packages/sdk-typescript/**`, `manifests/**`, `Dockerfile`, `package*.json`, `.github/workflows/ci.yml`).
  - Gate `langchain-strale` on `langchain_py_changed == 'true'` and add `cache: pip` (`actions/setup-python`) to both `langchain-strale` and `packages`.
  - Cache `~/.cache/ms-playwright` keyed on Playwright's version in `apps/web/package-lock.json` (`1.64.1`) in `web`.

---

### 10. [MEDIUM — REDUNDANCY] Repeated work across `gates:test`, `npm ci`, `mcp-server` builds, `fetch-depth: 0` checkouts, and duplicate workflows

- **Files & lines:**
  - **`gates:test` re-runs all 12+ gated scanners + `zapier-strale` + `guard-production-write-access` on EVERY PR (including docs-only PRs):**
    - `.github/workflows/ci.yml:858` (`npm run gates:test`, `13s`) runs `scripts/ci/docs-only-scanner-gate.test.mjs:103-117,158,177,181`, which executes all 12+ `docs_only == 'false'` scanners a second time under `runTraced()`, plus `guard-production-write-access.mjs` and `zapier-strale` a second time, and `check-cost-class-coherence.mjs` a **third** time—even on docs-only PRs where `ci.yml` explicitly gated those scanners off!
  - **`npm ci` runs 4–6 times per PR/push (`~212s` total in run `50806664632`):**
    - `ci.yml:164` (`packages`, `45s`), `ci.yml:241` (`integration-db`, `47s`), `ci.yml:330` (`image-boot-smoke`, `51s`—just to run 3 tiny DB-bootstrap scripts while `Dockerfile:23,43` runs `npm ci` twice more inside Docker!), `ci.yml:432` (`check`, `63s`—also `49s` on every docs-only PR in `50817180856` despite docs-only checks needing no native modules like `sharp`, `@duckdb/node-api`, or `c2pa-node`), `ci.yml:907` (`web`, `6s`), and `coverage-matrix-validation.yml:29` (a 6th `npm ci`, triggered even on unrelated root `package.json` edits via line `18`).
    - Daily crons `package-contract.yml:22` and `m3-digest-shadow.yml:35` also run full monorepo `npm ci` (~50s each) every day just to import 1–2 small packages (`@modelcontextprotocol/sdk` and `tsx`/`yaml`).
  - **`packages/mcp-server` builds up to 4 times per CI run; `packages/sdk-typescript` builds twice:**
    - `mcp-server`: `ci.yml:170`, `ci.yml:243`, `ci.yml:441`, and `Dockerfile:31`.
    - `sdk-typescript`: `ci.yml:168` and `ci.yml:448`.
  - **Redundant `fetch-depth: 0` checkout & git diff in `packages`:**
    - `ci.yml:139-157` does a full-history checkout and re-runs `git merge-base` + `git diff` on every PR (even docs-only: `10s` wasted in `50817180856`), duplicating `classify` (`ci.yml:65-91`).
  - **Duplicate checks across separate workflows:**
    - `check-shape-contracts.mjs` runs in 3 workflows: `ci.yml:643` (always), `audit-shape-contract.yml:30` (redundant runner spin-up on PRs touching `audit.ts`/`audit-record.ts`), and `weekly-drift.yml:129` (broken).
    - `check-fetch-timeout-coverage.mjs` runs in `ci.yml:573` (`--strict`, on every code PR and push to `main`) and again in `weekly-drift.yml:71` (pure static source scan that cannot drift without a push to `main`).
    - `design:check` and `design:test` (`package.json:29-30`, `ci.yml:697-698`) re-run 8 retired `quiet-material` brand-kit checks/tests alongside `open-flow` on every PR (worth confirming whether `quiet-material` preservation still requires per-PR gating or only on `design/**` edits).
- **Fix:**
  - Have `packages` consume `needs.classify.outputs.packages_changed` instead of running its own `fetch-depth: 0` checkout.
  - Gate `docs-only-scanner-gate.test.mjs`'s full 12-scanner trace to PRs touching `.github/workflows/ci.yml`, `scripts/ci/**`, or `apps/api/scripts/**` (and always on `main`/`merge_group`), instead of re-running all 12+ code scanners on every docs-only PR.
  - Delete `.github/workflows/audit-shape-contract.yml` (unless branch protection specifically names `shape-contract` as a required check—verify in repo settings first) and remove the static `fetch-timeout` and `audit-record-shape` steps from `weekly-drift.yml` (updating `config/scheduled-mechanisms.yaml`).
  - Remove `"package.json"` from `coverage-matrix-validation.yml:18` (or fold the 1s `coverage-matrix:check` step into `registers` gated on `coverage-matrix` changes so it never pays a 6th `npm ci`).
  - For `check`'s registers job (and docs-only PRs), test whether `npm ci --ignore-scripts` works for pure-JS register checks (skipping native prebuild installs for `sharp`/`duckdb`/`c2pa-node`).

---

### 11. [MEDIUM — COST & RELIABILITY] Missing `concurrency:` cancellation on PR workflows and missing `timeout-minutes` on 10 workflows

- **Files & lines:**
  - **No `concurrency:` block (7 workflows):** `ci.yml`, `audit-shape-contract.yml`, `coverage-matrix-validation.yml`, `m3-digest-shadow.yml`, `scheduled-retry.yml`, `stale-branches.yml`, `weekly-drift.yml`. Most costly is `ci.yml`: pushing rapid fixup commits to a PR runs multiple full ~28-runner-minute CI workflows simultaneously to completion.
  - **No `timeout-minutes:` (10 workflows, plus 4 of 7 jobs in `ci.yml`):** `ci.yml` (`classify`, `integration-db`, `check`, `web` have no timeout—GitHub defaults to **360 minutes**!), `audit-shape-contract.yml`, `coverage-matrix-validation.yml`, `m3-digest-shadow.yml`, `publish-mcp-entry-points.yml`, `publish-mcp-registry.yml`, `release-npm.yml`, `scheduled-retry.yml`, `stale-branches.yml`, `weekly-drift.yml`.
- **Fix:**
  - Add to `ci.yml`:
    ```yaml
    concurrency:
      group: ci-${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}
      cancel-in-progress: ${{ github.event_name == 'pull_request' }}
    ```
    (Never cancels `push` to `main` or `merge_group`.)
  - Add explicit `timeout-minutes` to every job (e.g., `classify: 5`, `typecheck-and-lint: 10`, `registers: 10`, `api-unit: 15`, `integration-db: 15`, `web: 15`, `weekly-drift: 20`, `release-npm: 15`, `stale-branches: 10`, `scheduled-retry: 5`).

---

## Proposed Lighter Setup (Keeps Every Safety Check)

### Target `ci.yml` DAG

```text
classify (10s, fetch-depth: 0, emits: docs_only, briefs_changed, api_changed, web_changed, packages_changed, langchain_py_changed)
  ├── registers        [ALWAYS]               (~35-45s after receipts + context fixes; fetch-depth: 0)
  │     └── all *:check + *:test registers, check-no-committed-secrets, check-pii,
  │         check-manifest-guaranteed-consistency, check-shape-contracts,
  │         guard-production-write-access, zapier-strale, apps/api test:docs
  ├── typecheck-lint   [api_changed || packages_changed]  (~90s; parallel tsc across workspaces + static linters)
  ├── api-unit (x3)    [api_changed]          (~3m wall-clock; vitest --project code --shard=1/3..3/3 under run-without-docs-reads)
  ├── integration-db   [api_changed]          (~3m 20s; unchanged)
  ├── image-boot-smoke [api_changed]          (~3m 15s; unchanged, now in parallel with everything above)
  ├── packages         [packages_changed]     (~1m 40s; TS + Python packages incl. n8n/ai-sdk/cli, with pip cache)
  ├── langchain-strale [langchain_py_changed] (~20s; 2-Python matrix with pip cache)
  ├── web              [web_changed]          (~1m 20s; blocking unit + astro check + preview build + /topup browser test, cached Chromium)
  │     └── web-live-review [web_changed, non-blocking, separate job] (continue-on-error, parallelized review.mjs)
  └── check            [ALWAYS, if: !cancelled()]  (~3s aggregator; fails if any required job failed or was unexpectedly skipped)
```

### Expected impact (estimates — moderate confidence until benchmarked in CI)

| Scenario | Current wall-clock | Proposed wall-clock | Runner-minute savings |
|---|---:|---:|---|
| Full push to `main` / `merge_group` | **19m 30s** (`50806664632`) | **~5–6 min** | Cuts `receipts:check` (-69s), `context:test` (-85s), `gates:test` dupes, `web` live review off critical path, `pip`/Playwright caches |
| Docs-only PR | **~4 min** (incl. `49s` `npm ci`, `70s` `receipts:check`, `99s` `context:test`, `13s` `gates:test`, `10s` `packages`) | **~45–60s** | Skips `packages` checkout; fixes `receipts:check` & `context:test`; gates full `gates:test` scanner re-run |
| API-only PR | **~19m 30s** | **~4–5 min** | Skips `web` (`-6m 43s`), `langchain-strale` (`-46s`), `packages` (`-10s`); runs `image-boot-smoke` + `api-unit` shards in parallel |
| Web-only PR | **~19m 30s** | **~2 min** | Skips `api-unit` (`-8m 20s`), `integration-db` (`-3m 20s`), `image-boot-smoke` (`-3m 16s`), `langchain-strale` (`-46s`) |

### Guardrails to update in the same PR(s) (do not skip)

1. **`scripts/ci/boot-workflow.test.mjs`:** Already expects `jobs.check` to depend on `image-boot-smoke` and hold the gate step at `steps[0]`. Keeping `check` as the thin aggregator job preserves both this test and GitHub branch protection's required check name without touching GitHub settings.
2. **`scripts/ci/docs-only-scanner-gate.test.mjs`:** Inspects `jobs.check.steps` directly; update it to inspect the split `typecheck-lint` / `api-unit` / `registers` jobs and keep the `run-without-docs-reads.mjs` invariant intact.
3. **`scripts/production-watch/retry.mjs:3`:** Update the `PREPARATION` regex to accept SHA-pinned `@[0-9a-f]{40}` step names (or add `name: Checkout` / `name: Setup Node` on every checkout/setup-node step) before SHA-pinning scheduled workflows.
4. **`config/scheduled-mechanisms.yaml`:** Remove the `weekly-drift-audit-record-shape` and `weekly-drift-fetch-timeout` entries in the same PR that removes those redundant steps from `weekly-drift.yml`, or `npm run scheduled:check` will fail.
5. **`release-npm.yml` and `release-pypi.yml`:** Keep exact file paths and `npm-release` / `pypi-release` environment names unchanged (bound to external npmjs.com / pypi.org OIDC trusted-publisher settings).

---

## Caveats & Items Not Verifiable From the Repo

- **GitHub environment & branch protection settings:** Required reviewers and deployment branch policies on `npm-release`, `pypi-release`, and `production-onboarding`, plus the exact list of required status checks on `main` (e.g., whether `audit-shape-contract.yml`'s `shape-contract` is required), live in GitHub repo settings and were not modified or queried beyond `default_workflow_permissions` and repo visibility.
- **`onboard-capability.yml` artifact contents:** Confirmed `.github/scripts/onboard-capability.mjs` does not write `ONBOARDING_RUN_SECRET` into `onboarding-results/`, but did not audit `/v1/internal/onboarding/run` server-side to confirm its JSON payload never echoes secrets or vendor tokens into the public artifact.
- **`run-without-docs-reads.mjs` overhead:** Measured `test:code` at `500s` under `run-without-docs-reads.mjs`, but did not run an A/B benchmark without `fs-trace-preload.mjs` to separate preload overhead from Vitest runtime.
- **Exact speedup of `context:test` memoization and Vitest sharding:** Estimated from the measured step timings (`99s` and `500s`) and source code inspection; actual numbers should be verified in CI once implemented.
