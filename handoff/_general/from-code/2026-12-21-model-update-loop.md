Intent: Build the model-update loop (detect newer Claude models, compare them in production safely, promote through a reviewed PR) after Petter asked on 2026-12-21 whether the registry stays current.

## Done
- Registry: per-async-context model override (`withModelOverride`), Sonnet 5.5 candidates for `capability_reasoning` and `digest`.
- `lib/model-compare.ts`: comparison library shared by `scripts/compare-models.ts` and the job.
- `jobs/model-updates.ts`: daily detection and comparison, ledger in `job_schedule` (no migration).
- `models:check` now requires settings and a price on every candidate.
- Doc `docs/operations/model-updates.md`; RECURRING row; DAILY-RUN link.

## Next
Receipt: archive/receipts/2026-12-21-test-run-model-update-loop.json (55 handoff tests, 5 vitest files; fail-before shown by mutating the cost-cap check and the once-only claim, both failed the tests).

Master reviews and merges; after deploy check `job_schedule` rows `model-update:%` and the bus post. Promote candidates within 7 days of a clean comparison.
