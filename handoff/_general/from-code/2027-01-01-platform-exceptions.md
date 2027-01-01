Intent: let other platforms offer our tools to their own customers, except a published list, and keep that list in one place.

- Every registered tool has one decision in `apps/api/src/lib/platform-resale.data.json`. `strale.io/platforms`, and `platform_resale` in `/v1/capabilities` and `/v1/solutions`, read it. `platform-resale.test.ts` fails when a tool has no decision, or when the decision disagrees with the tool's manifest or its sources' records in `vendor-terms.data.json`.
- A new tool needs a decision: `no_source`, `caller_source`, `open_terms`, `limited` or `checking`. Unclear terms are `checking`, which puts the tool on the list.
- When a tool joins or leaves the list, the test asks for a new date (`as_of`) and digest. The page shows that date.
- To take a tool off the list: read its source's terms, add a record to `vendor-terms.data.json`, then change the decision to `open_terms`.
- 18 sources got a record on 2027-01-01. A record also counts for the promotion job. `company-fundamentals`, not on sale that day, now has permitted source terms, so the job can list it once its tests pass.
- A tool with a source record must name that source in its manifest, so 27 manifests got `upstream_vendor`. Their answers now name it in `provenance`.
- 47 of the 290 tools on sale were on the list on 2027-01-01: 17 limited, 30 being checked. Most of the 30 are official registers whose licence text no script could read, and the blockchain tools.
- 79 of the 90 bundled checks have at least one listed step.
- Next: an account flag that refuses a listed tool, uncharged, for a platform's account.
