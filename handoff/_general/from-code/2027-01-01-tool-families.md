Intent: let several tools share one reviewed engine, each tool being a settings file with no code in it.

# 2027-01-01: tool families

## How to add a tool

1. Write `apps/api/src/families/eurostat/tools/<slug>.yaml`. Copy a neighbour. The known answers must be read from the publisher, at the address in `seen_at`.
2. `npm run families:gate -- --live --batch --slug <slug>` asks the publisher, records its answers, judges the tool and writes its manifest, its line in the terms record and its line in the pending releases.
3. `npm run families:check` is what CI runs: the generated files match the settings, and every tool still gives its known answers from the recording.

Never edit a generated manifest: change the settings and run `npm run families:build`.

## Where things are

- `apps/api/src/families/`: contract, registry, shared fetch (one limit and one breaker per source), recordings.
- `apps/api/src/families/eurostat/`: source, engine, settings, recordings. Four tools, new and hidden.
- `scripts/family-gate.mjs` and its planted-fault tests; `apps/api/scripts/families-build.ts`.
- `scripts/new-tool-upstreams.mjs` and `scripts/new-tools-lib.mjs` can now read a family tool. No condition is looser.
- `apps/api/src/capabilities/lib/eurostat.ts`: the Eurostat table list, place lists and parsers, moved unchanged out of `eurostat-data.ts`, so that loading the engine does not also register that tool.

## Known limits

- A code that is wrong in both the settings and the known answers passes. A person must read the definition against the question.
- Two tools that differ by a sub-group (women, young people) are not called duplicates.
- A Eurostat table must be on the curated list in `capabilities/lib/eurostat.ts`, and a new unit code needs one line in the engine.
- Two batches in parallel conflict in the terms record and the pending releases. Merge one, then run `npm run families:build`.
- A settings file the gate turns down keeps CI red until it is fixed or removed.

## To confirm

The Eurostat terms record was written for the `eurostat-data` tool. The family tools use the same table and place lists from the same code, and the record now names them.
