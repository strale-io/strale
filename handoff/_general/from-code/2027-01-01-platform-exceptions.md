Intent: let other platforms offer our tools to their own customers, except a published list, and keep that list in one place.

- Every registered tool has one decision in `apps/api/src/lib/platform-resale.data.json`. `strale.io/platforms`, and `platform_resale` in `/v1/capabilities` and `/v1/solutions`, read it. `platform-resale.test.ts` fails when a tool has no decision, or when the decision disagrees with the tool's manifest or its sources' records in `vendor-terms.data.json`.
- A new tool needs a decision: `no_source`, `caller_source`, `open_terms`, `limited` or `checking`. Unclear terms are `checking`, which puts the tool on the list.
- The same test reads every address a tool's code can reach, imports included, and fails when a tool off the list reaches one that no record covers. An address that is only a link, or is fixed by the caller, is explained in `executor-hosts.explained.ts`. It also fails when a tool off the list imports a listed tool's executor, unless that file explains why.
- When a tool joins or leaves the list, the test asks for a new date (`as_of`) and digest. The page shows that date.
- To take a tool off the list: read its source's terms, add a record with the sentence that permits passing the data on, then change the decision to `open_terms`. If the terms permit our sale but limit others passing it on, give the record `passing_on: "limited"`; the tool stays on the list.
- `au-company-data` is on the list until ABN Lookup's Web Services Agreement is read; the page showed a maintenance notice on 2027-01-01.
- A record also counts for the promotion job. `company-fundamentals`, not on sale on 2027-01-01, now has permitted source terms, so the job can list it once its tests pass.
- A tool with a source record must name that source in its manifest. `provenance.upstream_vendor` is filled from it only when the tool does not state its own `acquisition_method`; the tools that do (several company registers, for example) name their source in their own fields.
- 50 of the 290 tools on sale were on the list on 2027-01-01: 19 limited, 31 being checked. 79 of the 90 bundled checks have at least one listed step.
- Customers who already offered our tools: the conditions, the list included, bind them only after an email at least 30 days ahead (DECISION-QUEUE.md, 2027-01-01). No email has been sent.
- Next: an account flag that refuses a listed tool, uncharged, for a platform's account. It must never switch itself on for an existing customer: someone turns it on per account, and for a customer who already offered our tools only after those 30 days.
