Intent: never search a name that may be a person's only as a company, in adverse-media-check, sanctions-check and officer-pep-screen, and say in the adverse-media answer which way it was searched.

**The problem.** adverse-media-check chose the vendor's person or company search with its own suffix list, matched anywhere in the name and in any case. "JURONG PORT LIMITED" was searched only as a person and "Maria da Silva" only as a company. sanctions-check had that fault fixed on 2026-12-20, but the shared rule still took endings such as "K.K.", "N.V.", "SIA", "SE" or "SA" as proof of a company once two words stood before them. "Suresh Kumar K.K." was then screened only as a company, and officer-pep-screen left out names ending in dotted initials such as "Venkata Rao N.V.".

**What changed in all three tools** (`lib/screening-input.ts`).
- Only an ending that cannot be a surname or initials decides "company" on its own: Ltd, Limited, Inc, Incorporated, Corporation, GmbH, S.r.l., S.p.A., A/S, ApS, Oyj, d.o.o. and s.r.o., in that spelling. In a name written all in capitals they do not decide it.
- Every other form no longer decides it. That covers forms in capitals that can be initials after a surname ("Perera JSC", "Fernando L.L.C.": LLC, LLP, PLC, LTD, INC, SARL, OOO, the JSC forms), short forms (AB, AS, AG, SE, SA, N.V., K.K., SIA and the like), "& Co", and trading names (t/a, trading as, d/b/a, dba). "Corp" is with them because it is a real surname, and so is "plc" in any case. sanctions-check and adverse-media-check search such a name both ways, so "Volvo Cars AB" now uses two vendor requests. An explicit `entity_type` still wins.
- officer-pep-screen screens such an officer. Within the same rank, names that end in any legal form, also in capitals, or are trading names come after the others. A company without a form we recognise can still take a place. Whoever does not fit is listed in `skipped` and makes `all_people_screened` false, as before.

**What changed in adverse-media-check.**
- Both searches run in parallel; each is repeated once if it fails for a moment. The result does not depend on which one answers first.
- One search fails for good: if the other found nothing, the whole answer comes from the fallback web search. If the other found coverage, the call fails without a charge. A request the vendor refuses (4xx) always fails the call.
- A vendor answer without hit counts is a failure. If it cannot be read but shows a positive count or a listed article anywhere, the call fails without a charge and the fallback is not used, because the fallback could answer "none". Counts are never below what the answer itself lists.
- A repeat gets at most 5 seconds and never more than what is left of the vendor's 20. The whole call, fallback included, ends within 28 seconds; it could pass 30 before.
- New output fields: `screened_as`, `hit_counts_may_include_duplicates`, and `matched_as` on each vendor article.

**How two answers are counted.** The vendor counts every match but lists at most ten articles per category. Per category we add the two counts and take off each article that both lists contain. Two articles are the same when link, headline and time all match, since one page can carry several articles. When a list is cut short, the count is an upper limit and `hit_counts_may_include_duplicates` is true. The total is never below either side's total or the largest merged category. In `top_articles` the two searches take turns, each with its severe articles first and then its newest.

**Behaviour differences.**
- An `entity_type` adverse-media-check does not know is refused, unbilled, in the words of sanctions-check. Before, it was ignored. No caller in this repository sends one; production usage was not checked.
- Bundles pass no type, so a registry name in capitals uses two requests.

**Not published yet.** These are report-only tools, so the corrected `entity_type` description of both tools, the new schema fields, the corrected fallback limitation and the two corrected officer-pep-screen limitations reach the production catalogue only through a startup-migration block, which needs Petter's approval. The code works without it.

**Tests.** `adverse-media-check.routing.test.ts`, `sanctions-pep-screening.test.ts` and `officer-pep-screen.test.ts`. Receipts in `archive/receipts/`: `2026-12-23-test-run-adverse-media-routing-fail-before.json` and `-pass-after.json` for the first round, `-round2-fail-before.json` and `-round2-pass-after.json` for the second, `-round3-fail-before.json` and `-round3-pass-after.json` for the final code. Each fail-before runs the new tests on the previous round's code. In round 3 that code was given the two form lists and function names the tests import, with its old rules unchanged. The tests are driven from the two lists, which are also written out in full, so moving or removing one form fails a test. All vendor replies are stubbed; nothing was run against the live vendor.

**Follow-ups.**
- Publish the manifest text, after approval.
- The planning figure in block 0111 is out of date for adverse-media-check and sanctions-check.
- PR #1155 edits the same vendor call, so whichever lands second needs a rebase.
