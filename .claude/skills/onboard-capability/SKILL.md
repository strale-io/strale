---
name: onboard-capability
description: Use when creating, modifying or onboarding a capability (a new executor in apps/api/src/capabilities/, a new or changed manifests/*.yaml, a new slug, or "add a capability"). Walks the manifest-driven pipeline (onboard.ts --discover), field reliability, validation, readiness and smoke test required by the Capability Onboarding Protocol (DEC-20260320-B), and refuses to call the work done until readiness passes.
---

# /onboard-capability — get a capability through the pipeline

The prompt says **what** the capability does. This skill is **how** it enters
the system, and that part is not optional because the prompt left it out.
Authority: `CAPABILITY_ONBOARDING.md` (DEC-20260320-B) and
`CAPABILITY_ONBOARDING_PIPELINE.md` in `docs/governance/protocols/`. If this file
and they disagree, they win; fix this file. The reviewer's checklist is in the
root `REVIEW.md`.

## A new tool: what must be true (DEC-20261223-A)

Petter's standing approval of 2026-12-23 covers a new tool, company data
included, when all of this holds. `npm run new-tools:check -- --slug <slug>`
checks it, and CI refuses a new manifest that fails. Anything outside it needs
Petter's own yes, and the check has no override: a tool he approves separately
needs a reviewed change to the check.

| Condition | What the check wants | What you still have to judge |
|---|---|---|
| Terms | Every host the executor reaches has a row in `apps/api/src/lib/vendor-terms.data.json` with `resale: permitted`, `terms_url`, `accessed`, `deciding_quote` (the sentence that allows resale, in the vendor's words) and the slug under `capabilities`. If the terms say nothing, and the source is public and not about people: `resale: silent` with `notice`, `public_source: true` and `about_people: false` (an official register that names people: `about_people: true` and `official_register: true`, DEC-20270102-D), after the line under `## NOTICES` in `docs/company/DECISION-QUEUE.md` has stood for 72 hours without an objection (DEC-20270101-A, number 2). Only a source that was never in the register on main may become `silent`; any other needs Petter's decision first. Put what the terms do say in `findings`. If the terms leave resale open and Petter accepted selling the tool in a decision: `resale: unverified` with that decision in `accepted_in` and in `decision_ref`, and its hosts listed for that decision in `config/accepted-sources.json`; `checks` in the manifest stays `pending`, and no `deciding_quote` is needed. A request whose address is not written in the code needs `upstream_note` in the manifest | That the sentence really allows resale, or that the terms really say nothing and Petter was also told in chat, that the source is official or licensed or has its notice, that a decision named in `accepted_in` covers every source on the record, that `upstream_note` is true, that a page the caller names is read with the safe page reader (`web-provider.ts` or `safe-fetch.ts`), and the requests the check cannot see (below) |
| Tests | `apps/api/src/capabilities/<slug>.test.ts` with test titles tagged `[success]`, `[not-found]` and `[upstream-failure]` (computed tools: `[success]` and `[bad-input]`, plus `[upstream-failure]` if it calls a model); a known answer; a `cost_class`, a paid one if a vendor that charges is called (below); for a paid source, a health probe that costs nothing | That the tests would fail if the tool broke |
| Website | The category or slug is placed in `apps/web/src/content/jobs.ts`; a `<country>-company-data` tool has its country in `countries.ts`; the tool is not hidden or deactivated. The page and lists come from the live API at the next daily rebuild; hand-written copy in `tool-pages.ts` is optional | Whether the tool deserves its own page copy |
| External text | `name`, `description` (50 to 160 characters) and at least three `search_tags`, all passing `npm run claims:check`; a row in `docs/release/pending-tool-releases.yaml` | That the text is true and says what a buyer would search for |
| Price | `price_cents` of at least 2 and above `external_cost_cents`, with no ceiling; a tool that calls a vendor that charges must state `external_cost_cents` | That the stated cost is the most one call can cost |

A new tool also needs a decision in `apps/api/src/lib/platform-resale.data.json`: may another platform offer
it to its own customers? `open_terms` needs a permitted terms record for every source. Unclear terms are
`checking`, which puts the tool on strale.io/platforms. `platform-resale.test.ts` fails without a decision. It also fails when a
tool off that list reaches an address, in its own file or an imported one, that no record covers.

Every web address written in the tool's code counts as a source, wherever it
stands. If one is only text for the reader, such as a licence link, add it to
`NOT_REQUESTED` in `scripts/new-tool-upstreams.mjs` with the reason. If a request
goes to an address the code does not write out (the page the caller names, a link
in an answer), say where it goes and why that is allowed in one sentence:
`upstream_note: "..."` in the manifest. The check prints it for the reviewer. A
page the caller names goes through the shared safe page reader (DEC-20270101-A). If
the tool reaches a host the caller names in another way, it needs Petter's own yes
before it merges, even though the check passes.

The check knows that a vendor charges when it is called through
`meteredVendorFetch` (write the vendor id out as text), its terms record has
`metered_id`, `apps/api/src/lib/dependency-manifest.ts` marks it `tier: "paid"`,
a file the tool reaches calls `assertPaidCallAllowed`, or it is the AI model.
Add a new paid vendor to those before you use it.

It also refuses `child_process`, imports from our own published packages, a path
outside the one the terms record covers (`new URL("/x", BASE)` and `u.pathname`
included), and a manifest where `processes_personal_data` is missing, or is
`false` while `personal_data_categories` is filled in.

**The reviewer of a new tool looks for what the check does not see:** a paid
vendor the check does not know; code run in a worker thread; a helper
picked from a map; `fetch` injected or handed on as a value, or `http` loaded with
`import()`; an address changed after it was made (`list.push`, `options.url =`);
an address inside a request body, such as a page a vendor fetches for us;
`"https://a.example" + x` or `BASE + "../x"`; a host written without `https://` in a request made
with axios or another client the check does not know; a module whose name is
computed; where a host redirects; DNS, WHOIS, raw sockets and
client libraries with their own connection; and any new `NOT_REQUESTED` line.

Outside the standing approval, whatever the check says: sanctions-type lists,
bulk screening data and other DEC-20260428-B builds, any new fixed cost,
sign-ups, accepting terms, contracts, never-lane sources, personal data
beyond the known kinds in `docs/strategy/2027-01-01-standing-permissions.md`
number 3, free tools, and tools that reach a host the caller names without the
shared safe page reader. A tool that only computes its
answer, with no outside source, is inside. The setup run for a new tool needs no
separate approval (DEC-20270101-E): start it once the tool's pull request is
reviewed, merged and live. That covers `onboard`, and `check` for the same hidden
tool, not a `backfill` of a tool already on sale.

## 0. Before writing code

- Read the onboarding spec: Notion page `32467c87-082c-819a-a731-d8a5f7237b33`
  if Notion is reachable, otherwise the two files above.
- **Data access** (DEC-20261023-A). Read `docs/governance/protocols/SOURCE_RULES.md`. Name the lane the upstream source is in:
  preferred (official API, licensed data, statutory registry), allowed with
  checks, or never. A "never" source stops here. Check that the host is **not**
  in `PROHIBITED_UPSTREAM_HOSTS` (`apps/api/src/lib/vendor-terms.ts`, the list
  of banned hosts) or `tos-blocklist.ts`. Record the terms verdict, meaning what
  permits per-call access or resale, with a link, in a `limitations` entry
  (category `coverage`). Declare the lane and method in the manifest's
  `data_access` block (step 2).
  For a new vendor, also add it to `config/vendors.yaml`. That register is a
  shadow only until M4; the Notion Vendor Roster is still the authority.
- If the slug is in `DEACTIVATED` in `apps/api/src/capabilities/auto-register.ts`,
  stop and find out why before you reverse it.
- A compliance data service (sanctions, PEP, UBO, adverse media, registry
  self-builds) must meet the DEC-20260428-B engineering bar. That is a build
  Petter decides on, not a routine onboarding.
- A new vendor credential needs a row in `config/env-manifest.yaml`
  (`npm run env:check`) and a zero-cost health probe in
  `apps/api/src/lib/dependency-manifest.ts` (`skipAuth: true` on paid APIs).

## 1. Executor — `apps/api/src/capabilities/<slug>.ts`

- `registerCapability(slug, handler)`. It is auto-registered at startup; do not
  import it in `app.ts`.
- Return `{ output, provenance: { source, fetched_at } }`, with the
  acquisition method in provenance.
- Every external call has `AbortSignal.timeout()`, and caller-supplied URLs go
  through `safeFetch` (CI lints both).
- On a paid upstream, reject empty, null or sub-2-character input **before**
  the call (Principle B).
- Errors are structured: never raw HTML or a stack trace.

## 2. Manifest — `manifests/<slug>.yaml`

Start from `docs/governance/protocols/MANIFEST_TEMPLATE.md`. Required:

- `slug`, `name`, `description` (50–160 chars), `category`
- `input_schema`, `output_schema`
- `price_cents`: for a new tool, at least 2 and above what a call costs us, with
  no ceiling (DEC-20261223-A). Repricing outside the ranges in
  `docs/strategy/2027-01-01-standing-permissions.md` number 6 is Petter's call
- `search_tags`: phrases a buyer would type. They are written to the database
  when the tool is created and tuned there afterwards
- `data_source`, `data_source_type`, `transparency_tag`, `freshness_category`
- `maintenance_class`: the gate refuses a manifest without it, and its error
  names the allowed values (`VALID_MAINTENANCE_CLASSES`)
- `test_fixtures.health_check_input`
- at least one honest `limitations` entry
- `data_access`: `lane` (`preferred`, `allowed_with_checks`, or
  `not_applicable` when nothing is fetched), `acquisition_method`, and
  `upstream_vendor` when a vendor sits in the path. On `allowed_with_checks`,
  also `checks: recorded | pending`. `recorded` needs a `checks_note` with
  the evidence: what is fetched, whose terms were checked (a file or decision
  id), and how blocks are honoured. Without that evidence, write `pending`.
  Values and meanings are in `apps/api/src/lib/data-access.ts`, and
  `data-access-manifests.test.ts` fails without the block. The executor still sets its own method and vendor on any path
  that differs from this default, such as a fallback vendor.

Set `gdpr_art_22_classification` for screening or risk-synthesis output. The
description is a public claim: it must pass `npm run claims:check` and contain
no real person's data (`check-pii`).

You supply the known-answer input: a real entity you have verified works, not
a placeholder.

## 3. Pipeline

```bash
cd apps/api
npx tsx scripts/onboard.ts --manifest ../../manifests/<slug>.yaml --dry-run   # preview, no writes
npx tsx scripts/onboard.ts --discover --manifest ../../manifests/<slug>.yaml   # live: calls upstream, writes
```

`--discover` cannot be combined with `--dry-run`: the pipeline refuses the
pair, because `--discover` makes real (possibly paid) upstream calls and
rewrites the manifest. `--discover` executes the health-check input, writes `expected_fields` and
`output_field_reliability` back into the manifest, generates all five test
types (known_answer, schema_check, negative, edge_case, dependency_health) and
verifies the known answer. For an existing capability, use
`--backfill --discover --fix`.

**It writes the production database** through the operator write credential
under `autonomousAuthority("capability_onboarding", "DEC-20260812-A")`. The new
row starts invisible (`lifecycle_state='validating'`). If this session does not
hold the credential, the status is `AUTHORIZATION_UNAVAILABLE`: stop and
report. A missing permission is a stop, not something to work around.
Do not pass `--force-override-authority`: it resets admin-set fields such as
`price_cents` and `freshness_category`, which is a pricing change. Do not pass
`--skip-gates` either: it skips validation. If a gate blocks you, fix the
cause, or stop and report it.

## 4. Field reliability (review the generated manifest)

`--discover` marks every field `guaranteed`. Downgrade honestly:

- `guaranteed`: present in every successful response. Only these get
  `not_null` assertions.
- `common`: usually present, but absent for some inputs. Type-checked only.
- `rare`: present for specific inputs only. Never asserted.

Asserting an optional field broke eight EU registries at once. If in doubt,
choose the weaker level.

Set `avg_latency_ms` from the measured run. Without one, estimate from the
transparency tag: algorithmic 20 ms, ai_generated 3000 ms, mixed 2000 ms; for
an external API, use similar capabilities.

## 5. Verify

```bash
cd apps/api
npx tsx scripts/validate-capability.ts --slug <slug>
npx tsx scripts/smoke-test.ts --slug <slug>
curl -s -H "Authorization: Bearer $ADMIN_SECRET" "$STRALE_API_URL/v1/internal/onboarding/readiness?slug=<slug>"
```

The readiness response must be `ready: true` with zero issues. Use the internal
route: the public-ops route hides invisible capabilities, so a new one never
appears there. Then, from the repo root, run the repo checks the manifest
feeds:

```bash
node apps/api/scripts/check-manifest-guaranteed-consistency.mjs --strict
node apps/api/scripts/check-identity-fixture-shape.mjs --strict
node apps/api/scripts/check-tier-coverage.mjs --strict
node apps/api/scripts/check-cost-class-coherence.mjs
npm run claims:check && npm run env:check
npm run vendor-terms:check && npm run new-tools:check
```

## 6. Ship

- Before starting the production run, run
  `npm run new-tools:check -- --slug <slug>` on current `main`. The pull-request
  check only sees a tool in the pull request that adds it, so a later one can
  remove its price, tests or terms record. The onboarding workflow repeats the
  check before it touches the database, and skips tools older than the check.
- Same-day launch (DEC-20270102-B): onboarding leaves the capability invisible
  and off x402. `jobs/same-day-launch.ts` puts it on sale by itself, usually
  within hours, once every scheduled test has passed three times in a row and one
  real call has succeeded with the current code, manifest and price. It takes the
  capability off again when the same test fails twice in a row. Do not flip
  `visible` or `x402_enabled` by hand or in the same PR. A tool without scheduled
  tests (`paid_prepaid`) and a manual-review maintenance class never launch this way.
- Check whether the frontend `llms.txt` needs a change. A new category does;
  a new slug in an existing category does not.
- After launch, once the site has rebuilt (daily, 03:17 UTC), run
  `npm run tool:verify-live -- <slug>`. It reads the API and x402 catalogues,
  the tool's page, the tool list, the sitemap, `llms-full.txt` and MCP search,
  compares price and description with the manifest, and spends nothing. The tool
  is not finished until every line says ok.
- Package and directory texts do **not** update by themselves. They go in the
  next batch, which Petter releases. Waiting packages are listed in
  `docs/release/pending-tool-releases.yaml` (by folder name under `packages/`);
  directories are listed in `docs/operations/distribution-registry.yaml`:
  - npm: `strale-capabilities`, a copy of the whole catalogue, always;
    `mcp-server` when the tool joins a scoped server; `zapier-strale` when it
    joins a Zapier action (regenerate its schemas too); any other package that
    names the tool.
  - PyPI: `sdk-python` and the Python framework packages, only when one names
    the tool.
  - Directories that hold their own copy of our text (Glama, Smithery, the
    official MCP registry, Docker's MCP catalogue, x402 indexes and the rest of
    `docs/operations/distribution-registry.yaml`): only when the listing text
    names tools or categories that have changed.
- Report at session end: the readiness result, any steps the prompt did not
  mention, and any step you could not complete, with the reason.

## Common rationalizations (all wrong)

| Thought | Why not |
|---|---|
| "The prompt didn't mention a manifest." | The protocol exists because prompts never do. |
| "I'll mark it all `guaranteed`; tests will tell me." | They tell you by failing in production. Downgrade now. |
| "Readiness failed on something cosmetic." | Then fix it. A capability is not done until readiness passes. |
| "I'll add the limitation later." | Every capability has one. Write it while you know it. |
| "The health probe needs a real key to prove anything." | A 401 proves connectivity at zero cost. Authenticated probes burn quota four times a day. |
| "It's public data, so any fetch is fine." | DEC-20261023-A: lane first, terms recorded, stop at blocks. |
