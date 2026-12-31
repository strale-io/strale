Intent: the example answer shown with a tool never comes from a stored test answer, unless the tool only computes.

- `captureExampleOutput` (test-runner.ts) follows `example-output-policy.ts`.
- Every other tool has an example written by hand in its manifest; `manifest-examples.test.ts` fails when one is missing or does not fit its schema.
- The boot sync puts the manifest's example in place of a captured one. It only reports on compliance texts, so block 0215 (M154) does it for those five rows, once.
- After the deploy: compare `output_schema.example` in GET /v1/capabilities with the manifests, and look for `0215_writtenExamples` in the start-up log.

Left for a decision: `apps/api/src/db/backfill-output-examples.ts` is an old manual script that fills the same field from past answers. Nothing calls it. Delete it?
