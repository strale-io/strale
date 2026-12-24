Intent: a register lookup by number answers with the company itself, also when the register holds several entries under that number.

Stacked on PR 1343 (branch `claude/company-bundle-needs-record`, head d5a155c5).

**Why.** The Slovak register lists a company's branches and closed predecessors under the same IČO, in no fixed order. The tool read the first entry only.

**The rule now** (`pickEntry` in `slovak-company-data.ts`):
1. **Who holds the number.** Only entries whose `identifiers` hold this IČO without an end date count. If there are none, the ended entry that had the number to its end counts. An entry that now has another number never does. Technical entries that begin and end within a day are left out when there is another.
2. **Which of them is the company.** The one open entry that is not a branch. If nothing is open: the one ended entry that is not a branch. Its last name and address come from the search answer, because the entity answer leaves them out. If every entry is a branch and one is open: that one, with `is_branch: true`.
3. **Otherwise** the call is refused unbilled. It lists up to five entries, the open ones first, also as candidates. The caller sends `registration_number` together with `ico` to name one. Only entries from step 1 can be named. A number that no entry holds any more is refused with a text of its own.

End dates that have not come yet are read as open.

**What marks a branch.** The search answer gives no legal form, and no extra request is made. Names are read in the commercial register only: associations and trade unions elsewhere use the same words. Pobočka, odštepný závod, organizačná zložka and "o.z." with stops count on their own. Two signs count only beside another entry:
- "OZ" without stops and "filiálka", when the name begins with the other entry's name.
- Section "Po/", when an open entry is in another section of that register. Large public bodies are in section Po too.

Known gap: a branch of a foreign company in section Po whose name does not say so has `is_branch: false`. Its legal form is 995, "unspecified". The entity answer may name the role of its head ("Vedúci podniku zahraničnej osoby"), which could settle it. Not tried on public bodies.

**Names in a refusal.** Many registers list private persons, so a name is given only for registers that hold organisations (`ORGANISATION_REGISTERS`, `COMPANY_SECTION_RE`). The codes come from the code list CL010112 as the register sends it with each entry; the published list could not be opened. Left out as unsure, among others: 102 (schools), 36, 60, 69, 71, 74, 92, 101 and the farmers' codes. They read "a private person". Section Po reads "a branch or public body": it also holds branches named after foreign sole traders. Greek refusals give numbers only.

**`greek-company-data` read one entry too**, by tax number (AFM). It asked for one result, sorted by GEMI number. The register's own API description (https://opendata-api.businessportal.gr/api-docs) has an `isBranch` field that tells branch from parent. The refusal lists the GEMI numbers to send instead. One difference from the Slovak tool: an ended company beside an open branch is answered, because the register itself says which one is the branch. The Slovak tool refuses that case. Tested with stubs only: the register needs a key.

**Open, Greek bundles.** The example number 000237954001 in `db/kyb-solution-builders.ts` is a branch of a bank, by the comment in the Greek manifest and `apps/api/docs/v1-identity-coverage-matrix-2026-05-13.md`. It is not changed here: the live bundles take their example from the database, so it needs a startup block with its own number. The manifest's 296601000 is a fitting replacement.

**`gateTrips`** (`lib/solution-executor.ts`): a gate on null now also trips when the step returned null or a list. Gates on another value behave as before.

**The other register tools, for a lookup by exact number:**

| Tool | What was checked |
|---|---|
| Irish, Latvian | Whole dataset counted by number on 24 December: no number occurs twice |
| Estonian, Finnish, Singapore | One entry for the number tried |
| Spanish | Compares the number before it picks |
| Japanese | Read only: compares the number |
| French, Lithuanian, Slovenian, Canadian, Belgian, Dutch, Italian, Portuguese | Read only: takes the first record. Registers not reachable from here or need a key |
| Swedish | Read only: takes `organisationer[0]`. A personal number may have several; not tried |
| Austrian, Norwegian, Polish, UK, US, Australian | Read only: the number is the address of one record, so there is no list to choose from |
| Croatian | Read only: the detail request by OIB or MBS returns one record |
| Danish | Read only: the service returns one record per CVR number, and picks it itself |
| German | Read only: takes the first search hit with the same register type, number and a matching court name |
| Swiss | Read only: takes the first of a list. The API description says that a UID lookup returns a list of companies, each with a status. Worth one try with the key |

`cz-company-data` takes the first hit of a name search. That is another fault and not changed here.

**Merging.** PR 1291 changes the same Slovak file. The only overlap there is the import lines: keep all three. Its French and Latvian conflicts come from PR 1343, not from this change. `sk-lv-fr-company-status.test.ts` needs `id: 1` in its Slovak entity, because PR 1343 refuses an answer without an identifier. With both done, its 201 tests pass (tried again after the review round, with 1291's side taken for the French and Latvian files).

**Tried on the public register** with the code of review round 1, slowly and with a generic user agent: 61 organisations, 56 answered with the right entry, 5 refused, none wrong. That was before review round 2. The five refusals are former state enterprises with several entries that have all ended. The review found two more kinds that stay refused: a university with two open entries of the same name, and a sole trader with an open entry in a second register. An answer takes two requests, a refusal one.

**Receipts** in `archive/receipts/`:
- Round 1, before = the new tests on the code of d5a155c5: `2026-12-24-test-run-register-entries-before.json` (22 of 24 fail), `…-register-entries.json` (24 pass), `…-register-entries-gate-before.json` (2 of 38 fail), `…-register-entries-gate.json` (38 pass).
- Review round 1, before = the new tests on the code of 0ce96cc5: `2026-12-24-test-run-register-entries-round-2-before.json` (26 of 41 fail, some only because `is_branch` and the candidates are new), `…-register-entries-round-2.json` (41 pass).
- Review round 2, before = the new tests on the code of 348811c2: `2026-12-24-test-run-register-entries-round-3-before.json` (26 of 71 fail, some only because a text changed), `…-register-entries-round-3.json` (71 pass).
