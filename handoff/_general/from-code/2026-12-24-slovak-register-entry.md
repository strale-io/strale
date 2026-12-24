Intent: a register lookup by number answers with the company itself, also when the register holds several entries under that number.

Stacked on PR 1343 (branch `claude/company-bundle-needs-record`, head d5a155c5).

**The fault.** `slovak-company-data` took the first entry the register returned for an IČO. The register also lists branches and closed predecessors under the same number, in no useful order. An ended entry then came back without a name, with status `inactive`, and was charged.

**The rule now** (`pickEntry` in `slovak-company-data.ts`):
- The one open entry that is not a branch.
- If nothing is open: the one ended entry that is not a branch. Its last name and address come from the search answer, because the entity answer leaves them out.
- If every entry is a branch and one is open: that one.
- Otherwise the call is refused unbilled and lists up to five entries with register number and dates.

The search answer gives no legal form, so a branch is known by its name (pobočka, odštepný závod, organizačná zložka, o.z.) or its register section "Po/". No extra request is made.

**`greek-company-data` had the same fault**, by tax number (AFM). It asked for one result, sorted by GEMI number. The register's own API description (https://opendata-api.businessportal.gr/api-docs) has an `isBranch` field that tells branch from parent. The same rule applies now, and the refusal lists the GEMI numbers to send instead. Tested with stubs only: the register needs a key.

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
| Swiss | Read only: takes the first of a list. The API description says that a UID lookup returns a list of companies, each with a status. Worth one try with the key |

`cz-company-data` takes the first hit of a name search. That is another fault and not changed here.

**Merging.** PR 1291 changes the same Slovak file. The only overlap there is the import lines: keep all three. Its French and Latvian conflicts come from PR 1343, not from this change. `sk-lv-fr-company-status.test.ts` needs `id: 1` in its Slovak entity, because PR 1343 refuses an answer without an identifier. With both done, its 201 tests pass (tried locally, with 1291's side taken for the French and Latvian files).

**Receipts** in `archive/receipts/`, before = the new tests on the code of d5a155c5:
- `2026-12-24-test-run-register-entries-before.json` (22 of 24 fail), `…-register-entries.json` (24 pass).
- `2026-12-24-test-run-register-entries-gate-before.json` (2 of 38 fail), `…-register-entries-gate.json` (38 pass).
