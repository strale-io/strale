Intent: the example answer shown with a tool never comes from a stored test answer, unless the tool only computes.

- `captureExampleOutput` (test-runner.ts) follows `example-output-policy.ts`.
- Every other tool has an example written by hand in its manifest. `manifest-examples.test.ts` fails when one is missing or does not fit its schema. `manifest-examples.run.test.ts` runs the real tool on the invented call in `test-helpers/example-calls.ts` and compares every value; it covers 37 of the 39 examples written in this change, not the older ones. `flight-status` and `ip-risk-score` are left out because both are switched off; add them when they come back.
- Five compliance examples wait for the founder's yes and come in their own pull request (`claude/compliance-examples`). Until then `manifest-examples.test.ts` names them as missing.
- The boot sync puts the manifest's example in place of a captured one.
- Deleted: `apps/api/src/db/backfill-output-examples.ts`, an old manual script that filled the same field from past answers. Nothing called it.

After the deploy: compare every closed tool's live example with its manifest (`output_schema.example` in GET /v1/capabilities). The sync writes every row that differs, its category included, unless it only reports on it: a compliance, methodology, kyb or kyc category in the manifest or the row, or an Article 22 class of screening signal or risk synthesis. Those keep their old example, and `manifest-text-report-only` names them in the log. A failed row is named in `manifest-text-row-failed`.
