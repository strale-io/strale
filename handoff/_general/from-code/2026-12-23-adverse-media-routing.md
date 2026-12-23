Intent: search a company name as a company in adverse-media-check, search an unclear name both ways, and say in the answer which way it was searched.

**The problem.** The tool chose the vendor's person or company search with its own suffix list, matched anywhere in the name and in any case. "JURONG PORT LIMITED" was searched only as a person and "Maria da Silva" only as a company. The answer did not show it. sanctions-check and pep-check had the same fault fixed on 2026-12-20; this tool was left behind.

**What changed.**
- Routing is `screenAs` in `lib/screening-input.ts`, the function sanctions-check uses. An explicit `entity_type` wins, a written legal form means company, anything else is searched both ways. No name is searched only as a person unless the caller asks for it.
- The two searches run in parallel through `lookUpAllWithRetry`. A search that fails for a moment is repeated once.
- If one search still fails and the other found nothing, the whole answer comes from the fallback news search. If the other did find coverage, the call fails without a charge: the weaker source could say "none" over hits we already hold.
- A vendor answer without hit counts is now a failure. It used to pass as an answer.
- New output fields: `screened_as`, `hit_counts_may_include_duplicates`, and `matched_as` on each vendor article.
- In the shared list, two dotted capitals after a single name ("Rao N.V.") no longer count as a certain company, because they can be a person's initials. This also affects sanctions-check (now screens both ways) and officer-pep-screen (now screens such a name instead of leaving it out).

**How two answers are counted.** The vendor counts every match but lists at most ten articles per category. Per category we add the two counts and take off each article that both lists contain. That is exact while the lists are complete. When they are not, the count is an upper limit and `hit_counts_may_include_duplicates` is true. By the vendor's documentation this cannot change the risk level: a list is only cut short past ten hits, and ten in one severe category is already the top level.

**Behaviour differences.**
- An `entity_type` the tool does not know is refused, unbilled, in the words of sanctions-check. Before, it was silently ignored. The published values were person and company, and no caller in this repository sends anything else. Production usage was not checked.
- An unclear name now uses two vendor searches instead of one. Bundles pass no type, so a registry name written in capitals uses two.
- A vendor failure is repeated once before the fallback is used, with a shorter time limit for the repeat.

**Not published yet.** This is a report-only tool, so its new schema text (the "both" value, the new fields) reaches the production catalogue only through a startup-migration block, which needs Petter's approval. The code works without it: input validation is in report mode.

**Tests.** `adverse-media-check.routing.test.ts`, with a table of over sixty names. Fail-before with the old source: `archive/receipts/2026-12-23-test-run-adverse-media-routing-fail-before.json`. Pass-after, with the neighbouring suites: `archive/receipts/2026-12-23-test-run-adverse-media-routing-pass-after.json`. All vendor replies are stubbed; nothing was run against the live vendor.

**Follow-ups.**
- Publish the schema text, after approval.
- The planning figure of one vendor unit per call in block 0111 is out of date for this tool and sanctions-check.
- PR #1155 edits the same vendor call, so whichever lands second needs a rebase.
