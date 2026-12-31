Intent: know from production's own network whether a hidden paid tool gives its reviewed answers, before it is listed.

Our tests never spend money, so a tool with `cost_class: paid_prepaid` has no test results. The onboarding workflow has a new mode, **check**, that someone starts by hand for one hidden tool.

- `apps/api/src/lib/paid-tool-check.ts` runs the tool's known answers through the executor a customer's call uses, inside the API server, and compares them with the deployed manifest.
- `capabilities/guarded-executor.ts` has a new context `paid_check`. It is the only Strale-side context that may spend, and only for `paid_prepaid`. It takes each call from `capability_budget_counters`: at most 3 calls a run and 5 cents a day for a tool, at the manifest's `external_cost_cents`.
- Results: `test_results`, one `test_run_log` row (tier `paid_check`) and one `health_monitor_events` row (type `paid_tool_check`) that names the results, with a hash of each question and expected answer. A listing block can read that event and see that a known answer was changed after the check.
- No wallet, no transaction, no schedule, no listing, no change to a known answer.
- A tool with more than 3 known answers, or one that costs more than 5 cents a call, cannot be checked this way yet.
- Before a check, onboard with discover off: mode onboard when there is no row, else backfill with fix on. Discovery replaces the reviewed answer with checks that a field is present. The check compares with the manifest's reviewed answers and refuses when others are stored.
- How to use it: `docs/operations/run-onboarding.md`, "Check a hidden paid tool".

After the deploy: run mode check for a tool that is on sale. It must answer "The tool is on sale already", which costs nothing.
