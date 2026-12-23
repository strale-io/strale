Intent: find out why finished tools are not on sale and make the permitted ones ready to launch.

# Unsold tools, 2026-12-23

The full table is in `docs/research/2026-12-23-unsold-tools.md`.

**Ready:** `fda-safety-search`, `citation-graph`, `google-news-search`, `eurostat-data`,
`entity-resolve`, `secure-random`. Terms, tests, known answers and descriptions are done.

**Next steps, after this is merged**

1. Run "Onboard capability" (needs the founder's approval each time): mode **onboard** for
   `secure-random`, mode **backfill** with discover checked for the other five.
   `google-news-search` makes a few paid searches of about a tenth of a cent each.
2. Add listing blocks for `fda-safety-search`, `citation-graph` and `google-news-search`. They
   cannot list themselves: `free_quota` suites run at most daily, about 35 results a week where
   the listing job wants 40, and paid suites are never scheduled.
3. `eurostat-data`, `entity-resolve` and `secure-random` list themselves after a green week, if
   `CAPABILITY_PROMOTION_ENFORCE` is on in production.
4. Do not onboard `package-docs` before the licence question in the research file is decided. It
   could list itself.

**Behaviour changes in tools that are not on sale:** `citation-graph` no longer returns author
names, and fails (uncharged) when every requested citation list is missing. `entity-resolve` no
longer takes VAT numbers.

**Not verified:** nothing was onboarded, no paid call was made, and the production database was
not read.
