Intent: make the one-week trial of paid monitors possible (approved by Petter on 2026-12-23): Strale's own account, strale.io only, at most EUR 5, nothing published. Monitors stay off for customers.

Branch `claude/monitors-trial`. How it works and what it costs: "The one-week trial" in `docs/strategy/2026-12-22-paid-monitors-design.md`.

## Petter: the setup run

After this is merged and deployed:

1. Open the repository in GitHub and click **Actions**.
2. Select **Monitors trial** in the left sidebar.
3. Click **Run workflow**. Keep the branch set to **main**. In the list, choose **start**.
4. Click the green **Run workflow** button and open the new run.
5. Click **Review deployments**, tick **production-onboarding**, and click **Approve and deploy**.
6. It should end with "Setup is done". Nothing runs or costs anything yet.

If it ends with "Stopped", the line says why. "Not created" for a tool is safe to repeat: run **start** again and only the missing ones are made.

## Petter: the setting

A session reads the account id in the Railway log (service strale), on the one line labelled `monitors-trial-account`; its `setting` field is the whole line. Never copy it into this repository, a PR or GitHub.

1. Railway → project Strale → service strale → **Variables** → **New Variable**.
2. Name `STRALE_MONITORS_ENABLED`, value `internal:<account id from the log>`.
3. Save and deploy the change. The week starts with the first run, a few minutes after the restart. Set it within 14 days of the setup run; after that the trial closes unused and cannot be started again.

## The session: after the restart

- Log line `paid-monitors-started` with `mode: internal`. A `paid-monitors-switch-not-understood` warning means the value did not parse and nothing runs.
- `paid-monitors` ok on `/health/jobs` within two minutes.
- Six `monitor-run` lines within about three minutes, each `ok`, and a `monitors-trial-summary` line with `reason: daily`, `switch_on: true`, `reconciles: true`. `whois-lookup` could not be tried from the build machine (port 43 is closed there): look at its line first.
- `/v1/monitors` still 404 for any other account's key.
- After about five hours: `url-health-check` has four `ok` runs, the last three with `changed_fields` `is_up` and `status_code`, then `monthly_cap_reached`; `monitors-trial-webhook` shows three `monitor.changed` and one `monitor.paused`; the summary's `alerts` say the same four as delivered.
- Every day: `slots_missing`, `charged_twice` and `charges_without_run` are 0, and `billed_cents` equals `debited_cents`. A slot missed during a deploy longer than an interval, or a `rate_limited` or failed run, is a finding for the week, not a reason to stop.
- At the end: a summary with `reason: ended`. Then have the Railway setting removed.

The workflow's **status** shows the same counts, but each run needs Petter's approval, so use the log.

## Stopping early

Any one of these is enough:

- Run the workflow with **stop** (approval as above): revokes the key and deletes the monitors, for good.
- Delete `STRALE_MONITORS_ENABLED` in Railway: nothing runs after the restart. Setting it again resumes the trial if its week is not over.

Without either it ends by itself seven days after the first run, or at EUR 5 if that comes first.

## After the trial, delete

- `.github/workflows/monitors-trial.yml`, `.github/scripts/monitors-trial.mjs`
- `apps/api/src/lib/monitors/trial.ts`, `trial.integration.test.ts`, `trial-workflow.test.ts`
- `apps/api/src/routes/internal-monitors-trial.ts`, with its import and mount in `apps/api/src/app.ts`, its group in `apps/api/src/openapi-internal-routes.ts` and its row in `apps/api/src/routes/internal-auth.test.ts`
- in `apps/api/src/jobs/paid-monitors.ts`: `endTrialIfDue` and `logTrialSummaryDaily` (`paidMonitorsTick` becomes `runMonitorTick` again)
- the `oncePerKeyAndTool` option in `apps/api/src/lib/monitors/create.ts`
- `MONITORS_TRIAL_ACCOUNT_EMAIL` in `apps/api/src/lib/internal-accounts.ts` (put the address back in the list)
- the trial sentence in `config/env-manifest.yaml` and the section in the design document

Keep `lib/monitors/create.ts`, `lib/monitors/delete.ts`, `lib/onboarding-run-auth.ts`, the `monitor-run` line and the `last_customer_call_at` change. Wait until the ended trial's last alerts are gone (24 hours).

Tests: receipts `archive/receipts/2026-12-23-test-run-monitors-trial.json` (pass) and `...-monitors-trial-cap-fail-before.json`, `...-end-fail-before.json`, `...-figures-fail-before.json` (guards removed).
