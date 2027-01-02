# Run capability onboarding

Use this after a capability's manifest and executor have been reviewed, merged
to `main`, and deployed to the API. You do not need a laptop terminal or a
database password. GitHub holds only a secret that can trigger this operation.

## One-time setup (Petter)

1. In your password manager, open its password generator. Generate a random
   password of at least 32 characters (64 letters and digits works well).
   Save it as “Strale onboarding trigger”. Use a different password from
   `ADMIN_SECRET`. Keep it private.
2. Open Railway → the Strale project → the **API service** → **Variables**.
   Add `ONBOARDING_RUN_SECRET` and paste the password as its value. Apply the
   change and wait for deployment to finish.
3. Open the `strale-io/strale` repository in GitHub → **Settings** →
   **Environments** → **New environment**. Name it `production-onboarding`.
4. Inside that environment, under **Deployment branches and tags**, select
   **Selected branches and tags** and add the branch `main` only.
5. Under **Environment secrets**, click **Add environment secret**. Name it
   `ONBOARDING_RUN_SECRET` and paste the same password. Save it.
6. The API address defaults to `https://api.strale.io`. If it changes, set the
   environment variable `STRALE_API_URL` under **Environment variables**.
   Use an HTTPS API address.

The secret is optional for API startup: until it is set correctly, this runner
is disabled. After setup, the maintainer should update the environment register
(`config/env-manifest.yaml`) from `set_in: [none]` to `railway` and `workflow`.
The register currently records setup as pending, rather than claiming it has
already happened.

## Each use

1. Open the repository in GitHub and click **Actions**.
2. Select **Onboard capability** in the left sidebar.
3. Click **Run workflow**. Keep the branch set to **main**.
4. In **slug**, type the capability slug, such as `eurostat-data`. For several
   capabilities, separate slugs with commas. Maximum: 50 for onboard/backfill,
   1000 for limitations, one for check; no duplicates. Only limitations accepts `all`.
5. Choose **onboard** to create a capability, or **backfill** to update an
   existing capability's tests, reliability, personal-data classification and
   limitations. Backfill preserves database-owned settings such as pricing.
   Choose **limitations** when only the limitation text needs updating.
   Choose **check** to run a hidden paid tool's known answers for real; it costs
   a few cents, see "Check a hidden paid tool" below.
   Choosing backfill acknowledges the existing CLI's manifest-drift warning;
   the manifest and column-authority checks still run.
6. Leave **discover** checked for a new capability, except one with
   `cost_class: paid_prepaid`: see "Check a hidden paid tool". In **limitations** and
   **check** mode, **discover** and **fix** are ignored, so either checkbox setting is safe.
   Discovery in onboard/backfill executes the capability using
   its manifest fixtures and returns suggested fixtures and reliability values.
7. Leave **fix** unchecked unless you want high-confidence fixture corrections
   (for example, matching a field's letter case).
8. Click the green **Run workflow** button. Open the new run to watch it.
9. When it finishes, read the **Summary**. “Completed” means the pipeline
   succeeded (and readiness is true for onboard/backfill). It lists rows created, updated and deleted,
   generated test types, known-answer verification and readiness issues.

Before onboarding a finished tool that is not on sale yet, look it up in
`docs/research/2026-12-23-unsold-tools.md`: some are waiting for a decision.

## Update limitation text for the whole catalogue

Open **Actions → Onboard capability → Run workflow**. Keep branch **main**,
choose mode **limitations**, enter **all** in **slug**, and click the green
**Run workflow** button. Wait for the API deployment containing the merged
manifests before starting. You can also enter specific slugs separated by commas.

This copies only the limitations from the reviewed manifests into the database.
It syncs deactivated tools too, without turning them on. It never runs a tool,
calls a vendor, discovers or verifies fixtures, generates tests, runs onboarding
hooks, writes readiness, or changes pricing, visibility, activity, x402 payments,
lifecycle settings or any other capability data. It costs nothing: there are no
paid tool calls or vendor requests.

The workflow reads all manifest filenames from its copy of `main` and runs one
slug at a time. Onboard and backfill still accept at most 50 slugs; limitations
accepts up to 1000. A failure for one slug does not stop the others, except when
authentication/configuration fails, the API is busy, or a run times out.

Each slug reports **unchanged**, **updated**, **not_found**, or **failed**, with
a reason. Updated results include counts of rows created, updated and deleted.
A changed text entry can appear as one deletion and one creation; an update can
mean its display order changed. Unchanged means the existing text already
matches. Not found means there is no capability row, and nothing was written.
The manifest is the source of truth: a stored limitation that is not in the
manifest is removed, as backfill already does. A manifest with no limitations is
refused rather than emptying the stored list.
Each slug is saved as one transaction: if it fails, that slug keeps its previous
limitations. Earlier successful slugs remain saved. After the run, the
maintainer verifies the served text through **GET /v1/capabilities**.

## Check a hidden paid tool

Our own tests never spend money, so a tool whose source charges us per call
(`cost_class: paid_prepaid`) has no test results. Before such a tool is listed,
someone can run its reviewed known answers for real, from production's network.

First put the reviewed known answers in the database, with **discover** unchecked:

- the tool has no row yet: mode **onboard**;
- it has one: mode **backfill** with **fix** checked.

Discovery would replace a reviewed answer with checks that a field is present.
The check compares with the reviewed answers in the deployed manifest, and refuses
to run when other ones are stored. Backfill does not replace stored answers for a
tool with a list of them; ask the maintainer.

Then choose mode **check** and enter one slug. The tool must be complete and hidden.
The run:

- runs the tool once for each known answer in the deployed manifest, inside the
  API server, with the same executor a customer's call uses;
- compares each answer with the reviewed one. It never changes a known answer
  and never runs the tool again for a failed one;
- runs the tool at most 3 times, and spends at most 5 cents a day on one tool,
  counted at the manifest's `external_cost_cents`. A run of the tool that was
  counted is not given back;
- stops when a run of the tool turns out to cost more than the manifest says;
- charges no wallet, writes no transaction and does not list the tool. Nothing
  starts it on a schedule.

What the budget does not promise:

- It counts runs of the tool, not requests to the supplier. A tool may ask its
  supplier twice in one run, for instance when the first reply is an error.
- Before it starts, the check looks whether all its runs fit in what is left of
  the day, and refuses if not. That is a look, not a reservation. Two checks at
  once stay within the 5 cents together, but each can end part-finished, which
  counts as failed.
- An answer may take 60 seconds. After that it has failed, but the tool is not
  stopped and may still finish its requests.

A check reaches the supplier the way a customer's call does. If the supplier
refuses our key, every tool that needs that supplier is taken off sale until the key
works again, just as after a customer's call.

The summary gives **passed** or **failed** for each answer, by its place in the
manifest's list, and the job fails if any of them failed. The log and the artifact
are public. So a reason says only what kind of failure it was, the HTTP status if
there was one, and which `test_results` row has the full text. What the supplier or
the tool wrote is never in it.

The answer itself is not stored, only a hash of it, because it can hold text of web
pages or a supplier that nobody has reviewed. For a failed answer the reason is
stored in full.

**Read the stored reason of every failed check before you list the tool.** Once a
tool is listed, the public test pages can show its results from the last 30 days,
failed checks included, and a supplier's error text can name a person.

Once a tool is on sale, `example-output` on the public test pages shows its newest
passed answer in full. A paid check gives it nothing to show, but another test run
could. If the tool's answers hold text of pages that are picked while it runs, add
it to `apps/api/src/lib/example-output-policy.ts` before you list it.

The results are kept as normal test results. A `health_monitor_events` row of
type `paid_tool_check` names them, with a hash of each question and expected
answer. A later listing can point to them, and see that a known answer was
changed after the check. Test results and these events are deleted after 30 days,
so list the tool before then or run the check again. A check that is cut off by the
time limit stores nothing but the runs it counted.

A passed check is a test result like any other for a solution that is switched off
and waits for each of its tools to have a recent pass. It can be the last thing such
a solution waited for.

## How a new tool goes on sale

`apps/api/src/jobs/same-day-launch.ts` looks at the hidden new tools every 15 minutes
(DEC-20270102-B). Nobody has to start anything.

- **On sale** when every scheduled test has passed three times in a row, at least 30
  minutes apart, and one real call has succeeded, all since the tool's code, manifest or
  price last changed. The tests run about once an hour while it waits, so this takes two
  to four hours. A tool on a free daily quota can need until the next UTC day.
- **Tested with what was reviewed.** The stored known answers must be the ones in the tool's
  manifest, the personal-data label must match it, and the tool must meet the readiness
  rules (`apps/api/src/lib/launch-review.ts`). If not, the tool is held and the job's log
  line says why. For a known answer that differs, run onboarding in backfill mode with
  `discover` off and `fix` on. Backfill skips a tool with several known answers; correct
  its stored rows in a startup block. A changed question or expected answer starts the
  three passes over.
- **The real call** runs the code a customer's call runs, as our own system account at
  price 0, with the tool's first known answer as input. It is recorded and never counted
  as customer use. A failed one is tried again after an hour, at most four times a day.
- **Off sale** when the same test fails twice in a row, at least 30 minutes apart. One
  alert says which test, and is sent again if it could not be delivered. The tool comes
  back by itself on new evidence. A stop in our own test machinery does not count.
- **Not taken off** while most of the tools this rule put on sale get no answer in the
  same kind of test together (at least three of them). That looks like a fault of ours,
  such as no outgoing network. One alert a day says so, and the failures without an answer
  so far stop counting. If they keep failing they stay on sale until someone finds the
  fault or unpublishes them. A tool that gives two wrong answers comes off even then.
- **Small groups are not protected.** The three must have been tested since the first
  failure. With one or two tools on sale, or with four of which only two have been tested
  since, tools can still come off one at a time in an outage. They come back by themselves.
- **Taken off by a person** stays off. The record of that is deleted after 180 days, so
  the rule also lets go of every tool still hidden 170 days after it was made, or after
  the rule took it off. From then on only a person can put it on sale.
- **A new tool on an old row:** `hong-kong-company-data` counts from the day its old row
  became the new tool (`REBUILT_ON` in `apps/api/src/lib/same-day-launch.ts`). It is the only
  one of the 15 with an older row. Any other retired name that is used again counts as an
  old tool and stays with the older daily job.
- **How fast it is gone:** a call is refused at once. The public list and the x402
  catalogue follow within a minute, search and the MCP server within ten.
- **Not covered:** tools created before 2 January 2027 (except the 15 that were waiting
  then), tools taken off or held for any other reason, tools without scheduled tests
  (`paid_prepaid`) and manual-review maintenance classes. Those keep the older job or
  need a person.
- At most 20 tools go on sale in 24 hours. The website follows within about an hour and a
  half (`.github/workflows/web-catalogue-refresh.yml`). If three rebuilds do not help, that
  workflow stops asking for more and fails every hour until the site matches.
- **The three passes start over after 30 days.** `apps/api/src/jobs/db-retention.ts` deletes
  the record of when a version was first seen, and the next look counts it as new. Only a
  tool that has waited that long notices.
- **What counts as a change:** the tool's own code, its manifest and its price. A change in
  shared code under `apps/api/src/lib/` or in an npm package is not seen, so the passes and
  the real call from before it still count.
- **Startup blocks 0191 and 0212** used to list `us-medical-device-check`,
  `us-drug-label-lookup` and `fda-safety-search` after a green week, without the real call.
  Block 0228 retires them, so these three follow the rule above. At the first start with
  block 0228 the two still run once before it. A tool they have listed stays on sale and is
  not taken off after two failures. The header of block 0212 still says that it also runs
  once a day (`runDailyListing`). That is out of date: the daily run is gone, and old blocks
  are never edited.

To see why a tool waits, read the `same-day-launch-tick` log line: `held` names the reason
for every hidden new tool that is switched on, also those only a person can list.

## Read the result

- **Completed:** limitations synced or already matched; in onboard/backfill,
  onboarding finished and readiness passed. This does not make
  a new capability publicly visible. Creation still sets `visible=false` and
  `lifecycle_state=validating`; x402 remains off by its existing database
  default. The existing hook generates/checks tests and warns about visibility;
  it does not publish the capability. The same-day launch job does that, usually
  within hours (DEC-20270102-B, see "How a new tool goes on sale"). Backfill preserves existing
  visibility, x402, activity and lifecycle settings, including when its hook fails.
- **Known-answer not verified or failed:** the existing CLI permits some
  execution refusals, transient errors and mismatches without strict mode.
  This runner preserves that behavior and reports it honestly, even if
  readiness passes. Ask the maintainer to inspect the JSON result.
- **Refused in check mode:** nothing was run and nothing was spent. The reason
  says what is missing: the tool is on sale already, is not complete, has other
  known answers stored than the manifest (run backfill with **discover** unchecked
  and **fix** checked), or today's budget
  is used up (it starts again at midnight UTC).
- **Needs attention:** the job fails. Follow the summary's explanation, then
  ask the maintainer if needed. A failed hook or readiness check can follow
  committed rows; inspect the result before retrying. If creation already
  happened, use backfill rather than onboard.
- **Secret not configured / misconfigured / does not match:** check the one-time
  setup. A secret shared with `ADMIN_SECRET` is refused. The batch stops on
  authentication or configuration failure. Never
  paste the secret into a workflow input, issue or message.
- **Manifest missing:** wait for the deployment containing the merged manifest.
- **Busy:** one run is already active. Wait for it to finish. The workflow also
  queues batches, and runs slugs sequentially.
- **Timeout:** a run has a five-minute budget. The batch stops, new database
  queries are refused, and the lock releases even if an executor never settles.
  Route runs skip detached fixture validation. Late executor results cannot start
  further onboarding writes, but already-issued database queries may still drain.
  Some rows may have committed. Ask the maintainer to inspect the run
  status and API logs before trying again.
- **Run not found:** results live in the API process and disappear on restart,
  redeploy or after 100 newer runs. A different API replica also cannot see
  them. Keep this service on one replica for this in-process runner. Inspect
  readiness and logs before retrying; do not assume nothing happened.

Under **Artifacts**, download **onboarding-results** for the full JSON response
for each attempted slug. If discovery or fix produced a manifest, its `.yaml`
file is included too. Ask the maintainer to review and commit that file to
`main`, checking the generated reliability annotations. Discovery marks fields
as guaranteed initially, which still needs review. The API never rewrites its
baked-in manifest files. Artifacts are retained for 14 days.

## Maintainer deploy verification

Dependencies: the server must register the runner ahead of the admin wall,
the deployed image must contain `manifests/`, and Railway must supply the secret.
`apps/api/src/index.ts` imports `app.ts`; `app.ts` mounts `onboardingRunRoute`
at `/v1/internal/onboarding` before `adminOnly`. `Dockerfile` copies `manifests/`
and starts `apps/api/dist/index.js`. The handoff records the exact line numbers
from the implementation commit.

After deploying, before setting the secret, send the following harmless empty
request. It must return **503**, with code `not_configured`:

```sh
curl --silent --show-error --max-time 20 --include \
  -X POST https://api.strale.io/v1/internal/onboarding/run \
  -H 'Content-Type: application/json' -d '{}'
```

After Petter configures the secret and Railway redeploys, the same request
must return **401**, with code `unauthorized`. Repeat with
`-H 'Authorization: Bearer intentionally-wrong'`; expect **401**. These requests
cannot start onboarding. A **404** means this version is not deployed; an admin
message instead of the onboarding-specific message means wiring needs review.

To confirm that check mode is deployed without spending anything, run the workflow
in mode **check** for a tool that is on sale, such as `iban-validate`. The job
must fail with "Nothing was run" and "The tool is on sale already". An `invalid_body` error means the deployed
version does not have the mode yet.

The runtime uses the API's existing connection and vendor keys. It records the
existing `capability_onboarding` authority under DEC-20260812-A in structured
start/finish logs, along with the run id. The CLI continues to use its existing
operator-authority gate. No database URL belongs in GitHub.
