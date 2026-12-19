# Fixes for the Strale integrations on Pipedream and Activepieces (2026-12-19)

Prepared by a session; Petter approved preparing them on 2026-12-19 (decision 7 in
`docs/strategy/2026-12-19-growth-decisions.md`). Nothing has been opened. Petter opens
each PR from his own GitHub account (by hand or through the ChatGPT agent tasks).

Why: both integrations still call endpoints that no longer work for their users, and
carry the retired "trust layer" and "quality score" wording.

| Repo | Broken today | Fix |
|---|---|---|
| `PipedreamHQ/pipedream`, `components/strale/` | `getQuality()` calls `/v1/quality/{slug}` (404; no action calls it). Descriptions say "290+ quality-tested" and "quality score"; links go to strale.dev. | Remove `getQuality()`, new descriptions, strale.io links, version bumps (package 0.1.1 to 0.1.2). |
| `activepieces/activepieces`, `packages/pieces/community/strale/` | The Trust Profile action calls `/v1/internal/trust/...` (401 for every caller). Descriptions say "Trust layer", "271 quality-scored", "27 countries", "Five free", "2.00 EUR trial credits". | The action calls `GET /v1/public/ops/tests/{capabilities,solutions}/{slug}` (200, no key) and is renamed Test Results (same key and props). New descriptions in the code and all nine i18n files, strale.io links, README, version 0.2.5 to 0.2.6. |

Checked on 2026-12-19 with curl against production: the old endpoints answer 401 and
404, the new one 200 for `iban-validate` and `kyb-essentials-se` and a clean 404 JSON
for an unknown slug; `/v1/platform/facts` lists 11 free tools and no trial credits;
`strale.io/signup`, `/docs` and `/tools` answer 200.

Distribution PR pre-flight (`docs/governance/protocols/DISTRIBUTION_PR_PREFLIGHT.md`):
no import or export changes in either repo (the Activepieces action keeps its key, its
`trustProfile` export and its props); both packages are existing integrations; the
descriptions match what the code calls; the wording follows each repo's neighbours.
Not done: building and linting the Activepieces piece inside the Activepieces repo.
Their CI runs that on the PR.

Files:
- `pipedream/` and `activepieces/`: the full edited files, at their repo paths.
- `pipedream.diff`, `activepieces.diff`: the changes against the upstream files of 2026-12-19.
- `PR-TEXT.md`: the PR title and body for each repo, following each repo's template.
