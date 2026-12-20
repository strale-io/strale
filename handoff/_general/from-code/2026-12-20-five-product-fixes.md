Intent: build the five product fixes Petter approved on 2026-12-20 ("yes. please keep the email in a genuine founder voice…").

Branch `claude/trusting-goldberg-cjgehu`, one PR.

1. Ambiguous company names return candidates as data (`details.candidates`, `details.field`, `details.fix`) on the UK, Canadian, Irish, French, German, Finnish and Japanese registers and on officer search and UK filing events. Refusals stay uncharged. Test: `apps/api/src/lib/company-name-match.candidates.test.ts`.
2. Low-balance email at about two days of the account's last-7-day spend (floor €0.50, ceiling €100, at most one a day per process). Test: `apps/api/src/lib/low-balance.test.ts` (bind shape included).
3. Composio description pack: drafted earlier, waits for Composio's reply (OUTBOX). No code.
4. Two guides: `check-websites-after-deploy`, `verify-supplier-registration-vat` (`apps/web/src/data/guides/`).
5. Cost recording: `apps/api/src/lib/free-upstreams.ts` lists 166 capabilities with free upstreams; they record a named zero instead of `unmetered_upstream`. Guard and behaviour tests: `apps/api/src/lib/free-upstreams.test.ts`.

Not done, deliberately:
- An LLM capability that returns without calling the LLM still records `llm_in_flight_or_unmetered`. Turning that into a known zero would undo the guard in `call-cost-inventory.test.ts` against LLM calls that bypass metering.
- Dilisense, Browserless and OpenRegister still record an unknown: their plan prices are not recorded. Pricing them needs the actual plan terms. With those three priced, KYB and invoice solutions would get a full cost.
- 29 manifests have no `data_access` block and stay unknown.

After deploy, measure coverage only over rows from 2026-10-28 onwards (cost recording started with #777): the share of paid revenue with a non-null `cost_cents`.
