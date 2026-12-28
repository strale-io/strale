# Strale: working instructions (Claude Code and Codex)

This is the main instruction file for both tools. `CLAUDE.md` imports it and adds
Claude-only notes. Keep it short: put detail in the files the reading map names.

## What Strale is

Strale is a global library of tools that AI agents use and pay for per call, with an
API key or a wallet over x402. Official-source company and compliance data is the
flagship (DEC-20261023-B).

- **Stack:** Node.js, TypeScript, Hono, PostgreSQL with Drizzle, Stripe Checkout for
  wallet top-ups, x402 USDC on Base, Railway (US East), self-hosted Chromium.
- **Layout:** `apps/api` (API, capabilities, database), `apps/web` (strale.io),
  `packages/*` (published SDKs, MCP server, framework packages), `manifests/*.yaml`
  (one per capability). A live tool's price is in the database: change it with a startup
  migration, not only its manifest (`apps/api/src/lib/capability-field-authority.ts`).
  `archive/` holds old records and 168 MB of test output: leave it out of searches
  (`rg --no-ignore` reads it).
- **What to work on:** `docs/plan/PLAN.md` is the one plan. Program files are records.
- **Commands** (Node 22, from the root): `npm ci`, then `npm --workspace=packages/mcp-server run build`
  or the API will not load. One test: `cd apps/api && npx vitest run src/lib/<file>.test.ts`.
  Types: `npm run typecheck`. App: `npm run dev` in `apps/api` (port 3000); all of Strale on test data, Linux: `docs/VERIFY.md`. Install `apps/web` separately.
- **Counts, vendors and free-tier facts** come from `GET /v1/platform/facts` or the
  database, never from prose. Stripe is live in production.

## Rules that always apply

1. **`main` deploys to production.** It changes only through reviewed pull requests.
   Never commit or push to it directly. Pushing a feature branch is routine backup.
2. **Know whose decision it is** (`docs/company/CHARTER.md`, DEC-20260815-A).
   - **You decide:** every technical question. Never ask Petter to settle one.
   - **Petter's standing yes covers:** merging your own reviewed work once the gates
     pass, turning services on or off, prices within €0.02–€1.00, refunds, retries,
     quarantine, promotion, delisting (never a service that earns money), and spending
     within €50 a week.
   - **It also covers adding a new tool** (DEC-20261223-A) when the source is official or
     licensed and its checked terms allow resale, it has relevant tests, the website shows
     it, and its external text and description are updated (or listed as waiting for a
     release). It costs at least €0.02 and more than a call costs us, with no upper limit,
     and brings no new fixed cost. `npm run new-tools:check` must pass. Free tools and tools
     that fetch a page or host the caller names still need Petter's yes. What else stays Petter's:
     `docs/strategy/2026-12-23-new-tools-standing-approval.md`.
   - **Only Petter decides:** spending beyond that or any new recurring cost; anything
     legally binding, vendor and licence commitments included; switching off something that
     earns money; one-way or outward-facing public acts (publishing packages, directory
     submissions, vendor contact, social posts); prices outside the band (those new
     tools excepted); new public claims; any change to a claim a regulator would read,
     weakening or withdrawing it included; new capabilities outside an approved plan or
     DEC-20261223-A; compliance data services under DEC-20260428-B; legal or grey-zone
     judgment. DEC-20261027-B and DEC-20261027-C grant limited exceptions.
   - **If you have investigated and it is still unclear whose decision it is, it is his.**
     Treat it as `approval_required`; silence is never a yes. The charter and the decisions win over this summary.
   - Being right is not permission. An `approval_required` item stays in his queue until
     he moves it. Production writes go through `apps/api/src/lib/production-authority.ts`.
     A missing permission is a stop, not something to work around.
   - Explicit current founder instructions take precedence over repository copies.
3. **Email is drafted, never sent** (DEC-20261221-A). Write the draft in Petter's Outlook
   and add a row to `docs/company/OUTBOX.yaml`. Never write to customers or prospects.
4. **Accounts and secrets** (DEC-20261027-C). Petter makes the final sign-up click,
   accepts terms, and handles passwords, 2FA and CAPTCHAs. Never print a secret.
   Production keys stay in Railway.
5. **Customer data.** No outreach based on transaction evidence. Usage data gives
   anonymous product insight only. Content is redacted after 90 days. Only Petter can
   widen this.
6. **Data access** (DEC-20261023-A).
   - **Never:** logins or fake accounts; getting around blocks; harvesting people data for
     resale (AML/KYB screening excepted); litigating platforms accessed by Strale;
     commercial aggregators such as allabolag and northdata, even per call; resale against
     vendor terms; media as content. Blocked sites are in `apps/api/src/lib/tos-blocklist.ts`.
   - **Allowed with checks:** a single public page a customer asks for, stopping at blocks,
     with an honest user agent and robots.txt honoured; per-call reads of public,
     non-personal sources whose terms permit it, with attribution (personal data published
     by a court or registry is returned as published); vendor data whose terms permit resale.
   - **Preferred:** official APIs, licensed data and statutory registries.
7. **Many sessions share this checkout.**
   - Edit files only in your own worktree. Never switch branches in the main folder.
   - Never use `git stash`: every worktree shares it.
   - Run `npm ci` in each worktree; never link `node_modules`. Remove worktrees with
     `git worktree remove`, never `rm -rf`.
   - If committed files suddenly vanish, run `node scripts/guard-tree-integrity.mjs` before
     diagnosing anything else.
8. **Decisions are never rewritten.** A change is a new decision that supersedes the old
   one. If a request conflicts with an active decision, quote it and ask Petter to confirm,
   supersede or revise. Global decisions always need his confirmation.
9. **Fix root causes.** Never bend a test, fixture, threshold or allowlist to make something
   look healthy.
10. **If Git is unavailable, stop** and fix that first.
11. **Finish the job.** Deliver the result, not instructions for getting it. If a tool fails, find
    out why and try another supported route before calling the work blocked. Never work around an
    access control or a refusal. A command that ran is not proof: open the result and check it.
    Collect questions into one message and keep working meanwhile. End with what you did, where it
    is, how you checked it and what is left.

## Before you do this, read that

Files without a path are in `docs/governance/protocols/`. Read the file before starting:
its steps are mandatory even when the request doesn't mention them.

| When you are about to… | Read |
|---|---|
| Review a change or prepare one for review | `REVIEW.md` |
| Add, change or onboard a capability | `onboard-capability` skill, `CAPABILITY_ONBOARDING.md`, `CAPABILITY_ONBOARDING_PIPELINE.md`, `MANIFEST_TEMPLATE.md` (DEC-20260320-B) |
| Add or change an upstream source or fetch | `docs/strategy/2026-10-23-data-access-risk-rule-proposal.md`, `tos-blocklist.ts` and `vendor-terms.ts` in `apps/api/src/lib/` |
| Build sanctions, PEP, ownership, adverse-media or registry data services | DEC-20260428-B in `docs/decisions/ACTIVE.md` |
| Fix a cert-audit finding, or touch any money or compliance-critical path (wallet, audit trail, chain integrity, spend cap, idempotency) | `AUDIT_FOLLOWUP_TEST_COVERAGE.md` (DEC-20260504-A) |
| Fix a bulk job that has been failing silently (retention, archival, reconciliation, cleanup) | `BULK_OPERATION_DEPLOY.md` (DEC-20260504-B) |
| Add code that relies on a migration, env var, build step, startup hook or scheduled job | `DEPLOY_MECHANISM_VERIFICATION.md` (DEC-20260504-C) |
| Touch a `*-strale` package, publish metadata, or a pull request outside `strale-io` | `DISTRIBUTION_PR_INTEGRITY.md`, `DISTRIBUTION_PR_PREFLIGHT.md` (DEC-20260422-A) |
| Publish a package | the two files above, and `docs/release/npm-publishing.md` or `docs/release/pypi-publishing.md` |
| Switch a vendor | `vendor-switch` skill |
| Add a health probe or paid upstream call, or schedule a test | `TEST_INFRASTRUCTURE_COST_PRINCIPLES.md` |
| Work on test scheduling, free tier, x402 or KYB solutions | `CAPABILITIES_AND_QUALITY.md` |
| Change pricing, search, the website, positioning or payments | current entries in `docs/decisions/ACTIVE.md`; before a price rise or free-tier cut, `apps/web/src/content/price-changes.ts` |
| Return money, scores or dates from an endpoint | `WIRE_SHAPE_TRUST_ENDPOINTS.md` |
| Change a fact shown in several places | `DRIFT_PREVENTION_SURFACES.md`, `CROSS_REPO_UPDATES.md` |
| Change startup migrations or cite evidence | `EVIDENCE_RECEIPTS_MIGRATION_LEDGER.md` |
| Add an env var, model id or public claim | `CHEAP_EXTRAS_REGISTERS.md` |
| Change a design value | `DESIGN_TOKENS.md`, `design/README.md` |
| Create or remove worktrees, or run parallel agents | `SHARED_CHECKOUT_RULE.md`, `WORKTREE_NODE_MODULES_HAZARD.md`, `WORKTREES.md` |
| Hand building work to Codex, or build as a Codex lane | `docs/strategy/2026-11-01-codex-builder-lanes-decision.md` (DEC-20261101-A) |
| Prepare a sign-up, handle a key, or draft email | `docs/operations/accounts-and-email.md` |
| Write research or record an idea | `RESEARCH_AND_IDEAS.md` |
| Resume a longer program | `PROGRAM_REGISTER.md`, then `docs/programs/README.md` |
| Start or close a session, or read or write Notion | `NOTION_AND_SESSION_CLOSE.md` |
| File a report or add a file at the repo root | `REPORT_FILING.md` |
| Look up a decision | `docs/decisions/ACTIVE.md`; full text is where the entry points, or in Notion's Decisions DB (`docs/decisions/records/` holds inactive copies) |
| Supersede or contradict a decision | the Contradiction Protocol in `NOTION_AND_SESSION_CLOSE.md` |
| Do the daily run or write the CEO brief | `docs/company/DAILY-RUN.md` |

## How a session runs

1. **Orient.** Say in one sentence what the session is for, and whether it is Quick or Full
   (new features, decisions or more than two hours). `NOTION_AND_SESSION_CLOSE.md` lists what
   to read for each, pending notes in `handoff/_general/from-chat/` included. Read the active track's `next_action` and `resume_file` in
   `docs/programs/<program>/tracks.yaml`. Claude Code prints this at the start; Codex runs
   `npm run handoff:orient`.
2. **Work** in a worktree named `strale-wt-<track>`, on a `type/kebab-name` branch cut from
   `origin/main`. A cloud session has its own clone: use the branch it was given.
3. **Review.** Changes get the independent review `REVIEW.md` requires for their tier, in a
   separate context. The same provider is fine. Record `GO at <sha>, rounds: <n>` in the
   pull request.
4. **Ship.** Run `npm run preflight` before you push code: under a minute, and it catches most of what fails in CI.
   The session that opens a pull request merges it once review and checks pass,
   then confirms the result in production before calling it shipped. In a Claude cloud session
   `gh pr` fails (GraphQL is blocked): use `gh api` REST. After the review GO, queue the merge with
   `gh api -X PUT repos/strale-io/strale/pulls/<n>/ccr/auto_merge -f merge_method=squash`.
   Codex builder lanes never merge.
5. **Close.** `npm run handoff:check` must pass: work committed and pushed, merged branches
   gone, and code changes matched by an updated `next_action` or a note in
   `handoff/_general/from-code/`. Codex runs this itself before finishing. Never delete
   anything listed in `scripts/handoff/baseline.json`. Details: `SESSION_CONTRACT.md`.

Give Petter times in Stockholm time. UTC is for logs, receipts and other machine records.
