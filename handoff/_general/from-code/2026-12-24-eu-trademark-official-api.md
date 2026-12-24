Intent: rebuild eu-trademark-search on EUIPO's official Trademark search API, off sale, so that it can be tried once the keys are set (DQ-42).

# EU trade mark search on EUIPO's official API

Nothing goes live. The tool stays on the DEACTIVATED list and there is no startup block.

## What was built
- `apps/api/src/capabilities/lib/euipo-client.ts`: login and request. The token is kept for at most 1 hour 48 minutes, shared between calls, and renewed once on a 401. Missing keys, a refused login and a refused subscription are Strale's own failure: unbilled, not counted against the tool. No key, token or reply text reaches an error or a log.
- `apps/api/src/capabilities/lib/eu-trademark.ts`: search by name or number, narrowed by owner, class and status. "none" only when EUIPO counts 0; an answer that does not fit the documented shape or the search is a register failure.
- The tool refuses, unbilled, while EUIPO_ENVIRONMENT is not `production`: the sandbox holds sample records.
- Provider `euipo` in `dependency-manifest.ts` is `held`, so nothing probes EUIPO.
- Terms recorded as `unverified`; vendor row `held`.

## Trying it once the keys are set
`cd apps/api && npx tsx scripts/smoke-euipo-trademark.ts`, where the three EUIPO_ variables are set. It follows `smoke-japan-corporate.ts`: it calls the library directly, without the dispatcher, the database or a charge. Three searches; it prints counts, which fields are filled and error codes, never a key, reply or owner name.

## Not proven until a first real login
No request was sent to EUIPO's login or API. Open until then: the login itself, how long a token lives, quoting and wildcards in the search expression, whether `size` in the answer repeats the asked size (the code requires it), the order of marks without an application date, whether owner names are given, and the production addresses.

## Before relisting
The list is in DQ-42. In code: remove the DEACTIVATED entry and `held` on the provider, set the vendor row and `data_access` to what EUIPO answers, and add a startup block that brings the manifest's changed fields (schemas, cost class, transparency tag, limitations) and the flags into the database. A manifest change alone does not reach it.
