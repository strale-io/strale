Intent: never search a name that may be a person's only as a company, in adverse-media-check, sanctions-check and officer-pep-screen, and say in the adverse-media answer which way it was searched.

**The problem.** adverse-media-check chose the vendor's person or company search with its own suffix list, matched anywhere in the name and in any case. "JURONG PORT LIMITED" was searched only as a person and "Maria da Silva" only as a company. sanctions-check had that fault fixed on 2026-12-20, but the shared rule still took endings such as "K.K.", "N.V.", "SIA", "SE" or "SA" as proof of a company once two words stood before them. "Suresh Kumar K.K." was then screened only as a company, and officer-pep-screen left out names ending in dotted initials such as "Venkata Rao N.V.".

**What changed in all three tools** (`lib/screening-input.ts`).
- Only a legal form nobody carries as a surname or initials decides "company" on its own: Ltd, Limited, LLC, LLP, Inc, PLC, Corp, GmbH, SARL, S.r.l., S.p.A., A/S, ApS, Oyj, d.o.o., s.r.o., the JSC forms, OOO, and "& Co".
- Every other form (AB, AS, ASA, AG, SE, SA, SAS, N.V., B.V., K.K., SIA, EIRL, Oy, Bhd and the like) no longer decides it. sanctions-check and adverse-media-check search such a name both ways, so "Volvo Cars AB" now uses two vendor requests. An explicit `entity_type` still wins.
- officer-pep-screen screens such an officer. Within the same rank these names come after the others, so corporate directors do not take the places of people. Whoever does not fit is listed in `skipped` and makes `all_people_screened` false, as before.

**What changed in adverse-media-check.**
- Both searches run in parallel; each is repeated once if it fails for a moment. The result does not depend on which one answers first.
- One search fails for good: if the other found nothing, the whole answer comes from the fallback web search. If the other found coverage, the call fails without a charge. A request the vendor refuses (4xx) always fails the call.
- A vendor answer without hit counts is a failure. Counts are never below what the answer itself lists.
- A repeat gets at most 5 seconds and never more than what is left of the vendor's 20. The whole call, fallback included, ends within 28 seconds; it could pass 30 before.
- New output fields: `screened_as`, `hit_counts_may_include_duplicates`, and `matched_as` on each vendor article.

**How two answers are counted.** The vendor counts every match but lists at most ten articles per category. Per category we add the two counts and take off each article that both lists contain. When a list is cut short, the count is an upper limit and `hit_counts_may_include_duplicates` is true. The total is never below either side's total or the largest merged category.

**Behaviour differences.**
- An `entity_type` adverse-media-check does not know is refused, unbilled, in the words of sanctions-check. Before, it was ignored. No caller in this repository sends one; production usage was not checked.
- Bundles pass no type, so a registry name in capitals uses two requests.

**Not published yet.** These are report-only tools, so the corrected `entity_type` description of both tools, the new schema fields and the corrected fallback limitation reach the production catalogue only through a startup-migration block, which needs Petter's approval. The code works without it.

**Tests.** `adverse-media-check.routing.test.ts`, `sanctions-pep-screening.test.ts` and `officer-pep-screen.test.ts`. Receipts in `archive/receipts/`: `2026-12-23-test-run-adverse-media-routing-fail-before.json` and `-pass-after.json` for the first round, `-round2-fail-before.json` (new tests on the first round's code) and `-round2-pass-after.json` for the final code. All vendor replies are stubbed; nothing was run against the live vendor.

**Follow-ups.**
- Publish the manifest text, after approval.
- The planning figure of one vendor unit per call in block 0111 is out of date for adverse-media-check and sanctions-check.
- The officer-pep-screen manifest names surnames but not initials, and does not mention the new order within a rank. It was left alone because it is limitation text a regulator may read.
- PR #1155 edits the same vendor call, so whichever lands second needs a rebase.
