Intent: record which of the 69 proposed official data sources we may resell per call, under which conditions, and in what order to build them.

**What was done**

- Added `docs/research/2026-12-23-api-expansion-backlog.md` and regenerated `docs/research/README.md`. Docs only; no code, manifest or price changed.
- 69 rows: 10 allowed, 32 allowed with conditions, 21 unclear, 6 not allowed. For 8 of the unclear rows a page refused our reader; those are recorded as not permitted.
- Terms for the sources in batches 1 and 2 were opened again on 2026-12-23 and the deciding quotes compared word for word. All matched. The other rows rest on the first check.

**Read before building**

1. Batch 1: the UK planning and flood tool returns to the UK property area that `auto-register.ts` has listed as parked since 2026-04-28. It needs its own full onboarding; do not switch the old executors back on.
2. Batch 2, USAspending: its D&B notice bans bot access to the website without saying how that applies to the documented API. Settle this first.
3. Batch 2, Statistics Canada: outside the required credit notice its name may not appear in material about our product without written authorisation.
4. UK Planning Data and Find a Tender: return references, not paid links to their pages.
5. Ask the European Patent Office in writing before signing up.
6. Read each source's terms again on the day its tool is built.

**Waiting**

- DEC-20261223-A, the rule for adding tools, is recorded by a separate pull request and was not on `main` when this was written.
- Petter: one sign-up round for free keys, and three held sources (SAM.gov exclusions, Health Canada stored copy, Hong Kong registry indemnity).
- How DEC-20261220-B (company data waits for a buyer) fits with the new rule is not decided here.

**Checks:** `research:check` (which covers ideas) and `docs:check` pass. No code tests were run; nothing executable changed.
