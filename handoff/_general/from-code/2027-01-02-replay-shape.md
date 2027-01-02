Intent: code that reads the first answer of a call also reads the answer to a repeated Idempotency-Key.

- On `POST /v1/do` a repeated key now answers with `result`, as the first answer does, for tools and bundles, completed and failed. The same fields stay at the top level, where OpenAPI documented them before. Removing them would break clients that followed it.
- Which calls count as repeats, and what is charged, did not change.
- `apps/api/src/lib/do/__fixtures__/replayed-call.json` is the answer that the client packages test against, so it has both forms too.

Seen on the way, not changed:
- A repeated call that named `task` and no tool still says `capability_used: null`.
- A repeated bundle has no `step_count`, because the record does not hold it.
