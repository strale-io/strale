Intent: record what still stops us-carrier-check going on sale, and how it will be listed.

# us-carrier-check: listing and source terms (2026-12-23)

## How it gets listed

No startup listing block; one was drafted here as block 0185 and dropped. The tool is `cost_class: free_unlimited`, so once it is onboarded its test suites run hourly and the daily promotion job (`apps/api/src/lib/capability-promotion.ts`) can list it after a green week: at least 40 results on at least five separate days. It fits what that job needs: hidden after onboarding, x402 method POST by default, and 600 ms, far below the 10-second limit for background jobs.

## What stops it today: source terms

No record in `apps/api/src/lib/vendor-terms.data.json` names `us-carrier-check`, and nobody has recorded a deciding sentence. Under DEC-20261223-A unclear counts as no.

- Portal metadata, read 2026-12-23: `az4n-8mr2`, `inys-ebih` and `p2mt-9ige` give no licence, only "Rights: public". `b7hi-urve` says "Rights: CC0 1.0".
- FMCSA's copyright and attribution notice, its website policies and DOT's web policies all answer 403 to our reader. That was not worked around.
- `docs/programs/agent-verticals/tracks.yaml` said on 2026-12-21 that the free test, terms included, had passed. The rewrite in #1283 dropped that and said the tool was waiting for an onboarding run; this change says what is missing. The 2026-12-21 research lists the FMCSA terms as unread (403).
- `docs/plan/PLAN.md` P-005 still includes this tool in the next onboarding run. That line is not changed here.

What closes it: someone opens https://www.fmcsa.dot.gov/mission/copyrightattribution-notice in an ordinary browser and records the deciding sentence, with the date, as a `permitted` record for these four datasets.

The stop in code is the source-terms gate in the promotion job, in PR #1292: without a permitted record the job holds the tool, however green it is. Until #1292 is merged, nothing in code stops it, so do not onboard this tool before then. Callers cannot run a hidden tool.

## Personal data

The manifest says `processes_personal_data: true`, `personal_data_categories: [name, address]`, `gdpr_art_22_classification: data_lookup`. DEC-20261221-B item 1 approved building the tool and says nothing about personal data. No approval of the classification is on record, and it is Petter's to give.

## Next

1. Merge #1292.
2. Petter: yes or no on the classification.
3. Record the FMCSA terms.
4. Then dispatch onboarding. `checkReadiness`, `onboard.ts` and the smoke test need a database and were not run.

The manifest has no `search_tags`. They need #1278 merged first, which adds the field; a drafted list is at commit 35977da3.
