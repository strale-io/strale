Intent: know from production's own network whether a hidden paid tool gives its reviewed answers, before it is listed.

Our tests never spend money, so a tool with `cost_class: paid_prepaid` has no test results. The onboarding workflow has a new mode, **check**, that someone starts by hand for one hidden tool.

- `apps/api/src/lib/paid-tool-check.ts` runs the tool's known answers through the executor a customer's call uses, inside the API server, and compares them with the deployed manifest.
- `capabilities/guarded-executor.ts` has a new context `paid_check`. It is the only Strale-side context that may spend, and only for `paid_prepaid`. At most 3 runs of the tool a check and 5 cents a day for a tool, at the manifest's `external_cost_cents`. For these tools `capability_budget_counters` holds cents, so a cost corrected during the day does not stretch the cap. It counts runs of the tool, not requests to the supplier: a tool that asks twice after an error is counted once.
- Results: `test_results`, one `test_run_log` row (tier `paid_check`) and one `health_monitor_events` row (type `paid_tool_check`) that names the results, with a hash of each question and expected answer. A listing block can read that event and see that a known answer was changed after the check.
- The workflow's log and artifact are public. Everything the check returns is a fixed sentence with numbers, a manifest field name or a row id in it, never a part of an error or an answer. The full reason is in `test_results`; read it for every failed check before listing, because listed tools show recent results publicly.
- `checkSolutionGates` (`apps/api/src/jobs/test-scheduler.ts`) counts a passed check as a recent pass for a switched-off solution. `test_results` does not say which kind of run a row came from, so leaving it out takes a join with the event. Not done here.
- No wallet, no transaction, no schedule, no listing, no change to a known answer.
- A tool with more than 3 known answers, or one that costs more than 5 cents a call, cannot be checked this way yet.
- Before a check, onboard with discover off: mode onboard when there is no row, else backfill with fix on. Discovery replaces the reviewed answer with checks that a field is present. The check compares with the manifest's reviewed answers and refuses when others are stored.
- How to use it: `docs/operations/run-onboarding.md`, "Check a hidden paid tool".

After the deploy: run mode check for a tool that is on sale. It must answer "The tool is on sale already", which costs nothing.
