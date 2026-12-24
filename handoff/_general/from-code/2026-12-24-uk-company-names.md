Intent: make uk-company-data and uk-filing-events answer only for the company whose exact registered name or number was sent.

# UK company data and filing history: exact names

Branch `claude/uk-company-data-names`, stacked on `claude/uk-people-lookups-exact` (PR 1365). No live call was made; every test uses made-up answers in the shapes Companies House documents.

## Rules now in the code

- Both tools find the company with `findUkCompany` in `lib/uk-company-lookup.ts`, as the owners and officers lookups do: exact name, a second search when there are more hits than one page, close or several names refused uncharged with up to five candidates.
- `company_number` without a number, with another name field sent: refused before any read.
- `uk-company-data` keeps the promise that `company_number` also takes a name, when it is sent alone. Placeholders (a closed list, compared as the whole value) and badly written numbers are refused; `lib/name-in-number-field.ts` holds both rules, so that other registers can use them. `uk-filing-events` never made that promise and takes numbers only.
- Digits in `company_number` are the number only when nothing but words such as "company no." stands with them, when the register's own name for the number stands right before them, or, with other words, when no legal form follows and they follow a name that ends in its legal form or are written in full (`SC999999`, eight digits from 0) and not between the words of a name. A number in full that opens the text is also read before a separator and one name ("02010123 - Sample Ltd"). A day written in eight digits, and digits after "account", "VAT", "order" and the like, are not the number. Otherwise the text is a name (`companyNumberIn` in `lib/uk-company-lookup.ts`). This rule also covers the two tools of PR 1365.
- A name sent with another country than the UK is refused before any read, in all four tools.
- `uk-company-data` reads no free text and calls no model. The `task` field it used to read was never in its schema, and a call without a number or a name was already refused before the tool ran.
- Filing history: a numeric total and as many filings as were asked for (or as there are), each with date, type and description; otherwise the register's failure. `filing_url` is null: Companies House documents no public address for a single filing, and its own link needs an API key. 0 filings is given only when the register has a history for the company (`filing_history_status`).
- The manifest texts, limitations included, reach the catalogue at the first start after the merge. There is no startup block.
- Officers are read up to 500 entries. `legal_representatives_complete` (new) says whether every current officer is listed, also by the register's own counts. An answer without a list, a total or a name is the register's failure.

## Merge

- After PR 1365. `lib/register-number.ts` and `lib/uk-company-number.ts` come from PR 1357; the second one exports two functions here, so this branch wins there.
- After, or together with, PR 1343: it stops a company bundle without a charge when the register step gives no company. Before that, a bundle whose register step refused is still charged when another step answers. In `uk-company-data.ts` this branch wins over the two lines PR 1343 changes; the import of `registerIdentifier` goes. Its test `register-record.test.ts` has a case for a UK record without a name ("gives the register's own number and no invented name"); such a record is now the register's failure, so the UK row goes from that list.
- With PR 1364: `manifests/uk-company-data.yaml` conflicts beside the `company_name` text; keep this text and PR 1364's `country_code`. In `company-bundle-record.pglite.test.ts` the changes named in the note on PR 1365 also cover the officers read.

## Open

- After the deploy, one live call per tool by number, by a full name and by a common name, and one company with more than 100 officers.
- The stored health check and known answer of `uk-filing-events` ask for "Rolls-Royce Holdings". If the register has a second company with that name, they are refused: move them to a company number then.
- `uk-filing-events`, `beneficial-ownership-lookup` and `uk-companies-house-officers` still look up a placeholder that is sent in `company_name`. `uk-company-data` refuses it.
- `transparency_tag` of `uk-company-data` is still `ai_generated`, in the manifest and the database. No model is used any more, so it should become `algorithmic`; that takes a change of the stored value too.
- `packages/zapier-strale` and `packages/n8n-nodes-strale`: the help text for name lookups is corrected here and reaches users with the next release of each package.
- `officer-search`, which is switched off, is the last UK tool on `pickByName`.
