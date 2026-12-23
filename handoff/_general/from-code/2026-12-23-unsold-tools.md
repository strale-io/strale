Intent: find out why finished tools are not on sale and make the permitted ones ready to launch.

# Unsold tools, 2026-12-23

The full table is in `docs/research/2026-12-23-unsold-tools.md`.

**Ready:** `fda-safety-search`, `citation-graph`, `eurostat-data`, `secure-random`.

**Waiting for the founder.** Both need a yes on a personal-data classification, which the
manifests only propose, as `data_lookup` (DEC-20261223-A):

- `google-news-search`: names of people in headlines and snippets. It also waits for a second
  answer: whether selling headlines, snippets and links is allowed at all (DEC-20261023-A).
- `entity-resolve`: names and addresses of sole traders in the GLEIF register.

**Listing without us:** `eurostat-data` and `entity-resolve` already have production rows, and
since #1157 their stored suites can turn green. The listing job may list them by itself around
25–28 December, with or without this change. `eurostat-data` may. `entity-resolve` may not, so
it is in the `DEACTIVATED` list in `auto-register.ts`, which takes effect at the deploy that
carries it. **Merge before 25 December, or the hold comes too late to be certain.**

**Next steps, after this is merged**

1. Run "Onboard capability" (needs the founder's approval each time): mode **onboard** for
   `secure-random`, mode **backfill** with discover checked for `fda-safety-search`,
   `citation-graph` and `eurostat-data`, and for `google-news-search` after both of the founder's answers.
   `google-news-search` makes a few paid searches of about a tenth of a cent each.
2. Add listing blocks for `fda-safety-search` and `citation-graph`, and for `google-news-search`
   after both answers. The first two run too few tests a week to list themselves, and paid
   suites are never scheduled.
3. `eurostat-data` and `secure-random` list themselves after a green week, if
   `CAPABILITY_PROMOTION_ENFORCE` is on in production.
4. `entity-resolve`, after the founder's yes, in this order: remove its `DEACTIVATED` entry and the
   "Currently unavailable." opening of its description, and deploy; backfill, so the stored known
   answer is the manifest's before the tool can be listed; then set `is_active` back in the
   database (a start only ever switches off). The backfill writes its rows but reports "not ready"
   until `is_active` is back. If it ever needs an active row, do both in one sitting.
5. Do not onboard `package-docs` before the licence question in the research file is decided. It
   could list itself.

**Same personal-data gap in tools on sale, not changed here:** `company-news` and `lei-lookup`
for certain. Likely also `google-search`, `serp-analyze`, `brand-mention-search`,
`gleif-l2-ubo-lookup`, `gleif-l2-children-lookup`, `vat-validate`, `food-safety-rating-uk`,
`npm-package-info` and `pypi-package-info`.

**Change to the test runner:** in a known answer, a check by value now counts on a `common` or
`rare` field too. Before, `entity-resolve` could name the wrong company and pass. This newly
enforces checks in 30 other manifests, listed in the pull request. Four of them have a list of
known answers, one test per entry: `austrian-company-data` (`euid`), `canadian-company-data`
(`match_confidence`), `spanish-company-data` (`nif`) and `wallet-age-check` (`has_activity`). Those
four were not checked against the live source. The runner judges the rows stored in the database,
so an older row may hold a value check its manifest no longer has: **look at new red known answers
after the first test cycle.** Fix the tool, its manifest or the stored row, never the rule. A red
test does not switch a tool off.

**Behaviour changes in tools that are not on sale:** `citation-graph` returns no author names,
says how many references it asked for and how many arrived,
and fails (uncharged) when no requested list arrives. `entity-resolve` takes no VAT numbers and
fails (uncharged) when it cannot name one company. `google-news-search` returns no image links
and fails (uncharged) when there is no news. `secure-random` refuses an empty list.

**Not verified:** nothing was onboarded, no paid call was made, and the production database was
not read.
