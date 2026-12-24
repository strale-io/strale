Intent: make the company tools for Denmark, Estonia, Norway, Switzerland and the United States answer only for the company whose number or exact registered name was sent.

# Exact company names: DK, EE, NO, CH, US

Branch `claude/registry-exact-names-a`, stacked on `claude/uk-company-data-names` (PR 1367), which is stacked on PR 1365. No live register call was made: every test uses made-up answers in the shapes the registers document.

## Rules now in the code

- `lib/exact-company-name.ts` holds the one rule. Each country gives it a table of legal forms with the source of each (`NORWEGIAN_NAMES`, `ESTONIAN_NAMES`, `SWISS_NAMES`, `DANISH_NAMES`, `SEC_NAMES`). Case, accents and punctuation aside, every word, digit and symbol counts. A form that was sent decides; one that was left out is fine when one company has the name.
- Several companies with the name, a close name, and a list that could not be read in full are refused uncharged with up to five candidates. Sole traders and persons are counted and never named.
- `lib/country-sent.ts`: a call that names another country is refused before any read, for a number as well as a name.
- A number field without a number is refused before any read. `lib/exact-company-name.ts` (`isMeantAsNumber`) tells a number from digits in a name, as in PR 1367.
- Free text (`query`, `task`, US `company`) still goes through a model that picks the name. Only a name that the text holds is looked up. A name field goes to no model.
- Norway: 100 names a page, three pages at most, then Brreg's search for the words in this order; if that is not complete either, a refusal.
- Estonia: the search shows ten names and gives no total, so ten entries count as incomplete unless the legal form that was sent narrows the list.
- Switzerland: Zefix gives an error when there are too many names. It is asked again for the legal form that was sent; without a form the call is refused.
- United States: the SEC ticker list first, then the companies named in 10-K, 10-Q and 8-K filings. `allow_low_confidence=true` is the one exception to the rule: it gives the likeliest company, marked "low", with a sentence that it may be another company. No bundle and no status check may pass that field on (tested).
- Denmark: a name is always refused. cvrapi.dk shows one company for a name and does not say if there are more. That company is the candidate.
- `lib/data-provider.ts`: when every provider of a chain failed and one of them refused the request, that refusal is the answer.
- Block 0204 brings the texts of `no-bankruptcy-check` to the database, because the text sync leaves compliance tools alone.

## Merge

- After PR 1365 and PR 1367. Live after, or together with, PR 1343 (or 1368/1370, which hold it).
- The pull request lists each trial merge and the test rows that change.

## Open

- After the deploy, one live call per tool by number, by full name and by a common name. The Norwegian known answer now sends "Equinor ASA".
- The known answer of `no-bankruptcy-check` now checks the company's name (contains EQUINOR). The production test suite takes it over when `apps/api/scripts/sync-known-answer-fixtures.ts` is run for that slug.
- `prospect-profile` has no record gate on purpose: without an SEC record its three website checks still run and the price is the same. Its text says so once PR 1364 is merged.
- An EIN with a hyphen in a US field is still read as a CIK, as before. The input label of the US company bundles mentions an EIN.
- `company` in capitals ("FORD") is read as a ticker when no listed company has it as its name.
- Estonian forms MTÜ and SA are not in the table: no readable official source was found.
- `packages/zapier-strale` and `packages/n8n-nodes-strale` texts reach users with the next release of each package.
- Next: FI, FR, CA, IE, ES, AT and DE the same way.
