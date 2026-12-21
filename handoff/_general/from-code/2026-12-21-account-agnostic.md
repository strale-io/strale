Intent: make Strale agnostic to which Claude account Petter is on (lane #111).

Added: docs/operations/claude-account-switch.md (per-account checklist), config/claude-routines.yaml + schema + `npm run routines:check` (CI), an "Account setup" block in session orientation (names of missing env vars only), DAILY-RUN.md now points at the routines file.
Not changed: who sends email; wow-core-owned files; .claude/settings.json.
Next: after merge, the master recreates the "Strale daily run" task on the active account from config/claude-routines.yaml (daily run has not run since 2026-12-05) and sets last_run in RECURRING.yaml when it runs. Prompts read alerts from the bus first, so lane #108 should land before the mail fallback is dropped.
