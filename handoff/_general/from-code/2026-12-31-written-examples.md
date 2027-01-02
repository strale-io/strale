Intent: the example answer shown with a tool never comes from a stored test answer, unless the tool only computes.

- `captureExampleOutput` (test-runner.ts) follows `example-output-policy.ts`.
- Every other tool has an example written by hand in its manifest. `manifest-examples.test.ts` fails when one is missing or does not fit its schema. `manifest-examples.run.test.ts` runs the real tool on the invented call in `test-helpers/example-calls.ts` and compares every value; it covers 42 of the 44 examples written by hand, not the older ones. `flight-status` and `ip-risk-score` are left out because both are switched off; add them when they come back.
- Five compliance examples were approved by the founder on 2 January 2027 (DEC-20270102-I). Every one that carries a company name says "(invented)"; `cz-unreliable-vat-payer` answers no name, so it shows all-zero numbers. Block 0215 (ledger M154) writes them once, because the boot sync only reports on compliance texts. Log item: `0215_writtenExamples`.
- The boot sync puts the manifest's example in place of a captured one.
- Deleted: `apps/api/src/db/backfill-output-examples.ts`, an old manual script that filled the same field from past answers. Nothing called it.

After the deploy: compare every closed tool's live example with its manifest (`output_schema.example` in GET /v1/capabilities). The sync writes every row that differs, its category included, unless it only reports on it: a compliance, methodology, kyb or kyc category in the manifest or the row, or an Article 22 class of screening signal or risk synthesis. Those keep their old example, and `manifest-text-report-only` names them in the log. A failed row is named in `manifest-text-row-failed`.
