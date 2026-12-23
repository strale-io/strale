Intent: record what still stops us-carrier-check going on sale, and how it will be listed.

# us-carrier-check: listing and source terms (2026-12-23)

## How it gets listed

No startup listing block; one was drafted here as block 0185 and dropped. The tool is `cost_class: free_unlimited`, so once it is onboarded its test suites run hourly and the daily promotion job (`apps/api/src/lib/capability-promotion.ts`) can list it after a green week: at least 40 results on at least five separate days. It fits what that job needs: hidden after onboarding, x402 method POST by default, and 600 ms, far below the 10-second limit for background jobs.

## What stops it today: source terms

No record in `apps/api/src/lib/vendor-terms.data.json` names `us-carrier-check`, and nobody has recorded a deciding sentence. Under DEC-20261223-A unclear counts as no.

- Portal metadata, read 2026-12-23: `az4n-8mr2`, `inys-ebih` and `p2mt-9ige` give no licence, only "Rights: public". `b7hi-urve` says "Rights: CC0 1.0".
- FMCSA's copyright and attribution notice, its website policies and DOT's web policies all answer 403 to our reader. That was not worked around.
- `docs/programs/agent-verticals/tracks.yaml` said on 2026-12-21 that the free test, terms included, had passed. The rewrite in #1283 dropped that and said the tool was waiting for an onboarding run; this change says what is missing. The 2026-12-21 research lists the FMCSA terms as unread (403).
- `docs/plan/PLAN.md` P-005 still includes this tool in the next onboarding run. The master session is changing that line.

What closes it: someone opens https://www.fmcsa.dot.gov/mission/copyrightattribution-notice in an ordinary browser and records the deciding sentence, with the date, as a `permitted` record for these four datasets.

The stop in code is the source-terms gate in the promotion job, in PR #1292: without a permitted record the job holds the tool, however green it is. Until #1292 is merged, nothing in code stops it, so do not onboard this tool before then. Callers cannot run a hidden tool.

## Personal data: approved

- **Question put to Petter in the master session:** "May these three tools go on sale marked as handling personal data?" (`us-medical-device-check`: names; `us-carrier-check`: name and address; `uk-planning-constraints-check`: address or postcode).
- **Answer:** "Yes to all three", 2026-12-23, about 16:33 CET. Relayed here by the master session.
- **What it covers for `us-carrier-check`:** `processes_personal_data: true`, `personal_data_categories: [name, address]`, `gdpr_art_22_classification: data_lookup`, as the manifest has it. A wider category needs a new question.

It does not start an onboarding run, and it does not settle the FMCSA terms. The tool still waits for that sentence.

## Known limits of the stop in #1292

- The admin publish endpoint does not check source terms.
- A tool that uses two sources and has a record for only one reads as permitted. This tool reads four datasets, so its record must cover all four.

## Next

1. Merge #1292.
2. Record the FMCSA terms.
3. Then dispatch onboarding. `checkReadiness`, `onboard.ts` and the smoke test need a database and were not run.

The manifest has no `search_tags`. They need #1278 merged first, which adds the field; a drafted list is at commit 35977da3.
