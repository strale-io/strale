Intent: every check in a bundle gets the input its tool reads, and a test fails when one does not. Branch `claude/bundle-definition-repairs`, from `main`, independent of the other open bundle PRs.

## What was wrong

Seven bundles were on sale from production rows alone, with no definition in the repository. The catalogue test reads the repository, so it never saw them. Four had steps that could not do their check:

- `repo-health-check` (€0.22): the dependency, license and secret steps ran at the same time as the repository analysis whose result they read, and the analysis did not return what they need.
- `pre-merge-check` (€0.32): the secret scan, the dependency audit and the license check were sent input names their tools do not read, two of them with a diff that such a check cannot work from.
- `api-quality-check` (€0.50): the documentation and test case steps were sent input names their tools do not read.
- `invoice-verify-sg` (€2.77): the invoice format check was sent an input name its tool does not read.

The HTTP log shows no successful purchase of any of the four since 24 November, on either rail.

## What changed

- **Definitions.** All seven bundles are in `apps/api/src/db/solution-catalogue.ts`. `kyb-essentials-sg`, `kyb-complete-sg` and `domain-security-check` are as they were sold (one input text aside); their input names are correct. No tool, step order or price changed in any bundle.
- **repo-health-check** runs the analysis first, then the other three. The secret scan covers the README only, and the text says so.
- **pre-merge-check** takes optional `package_json`, `requirements_txt` and `licenses` beside `use_case` and `workflow_yaml`. With only a diff, the review and the secret scan run and the other three say they were skipped; so does the license check when a use case is sent without licenses. The old optional `lockfile` input is gone: no step could read it.
- **api-quality-check** takes an optional `endpoint_description`; test cases are written for that endpoint and skipped without it.
- **`github-repo-analyze`** takes `owner/name`, and with `include_files` also returns the README, `package.json` and `requirements.txt` it already read, the license as a list, and what was found of each file. When `package.json` declares no dependencies it also reads `requirements.txt` (one extra request), so that `repo-health-check` audits that file or skips the audit. Without `include_files` the answer is as before. A dependency file too large to read whole is not returned, so it cannot be audited as if it were whole.
- **`invoice-validate`** applies the EU rules only to a seller in the EU, and names the rules it left out for others (`skipped_rules`, `seller_country`, `eu_compliant: null`). The country comes from `vendor_country`, the end of the address or the VAT number's prefix, also when the number is malformed (`apps/api/src/capabilities/lib/invoice-party-country.ts`). A town or a currency is not taken for a country, nor is a two-letter code that is also a US, Canadian or Australian state, unless the postcode or the VAT number settles it. Unknown is said, not guessed. Sellers in Monaco and the French overseas departments, the Isle of Man and Åland have their number held against the French, UK or Finnish form.
- **`solution-executor.ts`** skips a step when the caller left out an input that its tool requires while another input of the step was sent. PR 1315 skips only when all inputs are missing or an earlier step gave nothing. It also fills a default that the bundle's own input schema documents (`default`) for an input the caller left out, but never for a step that got nothing else.
- **`invoice-process`** documents EUR as the target currency when none is sent, and converts to it as it always did. Before this default, the new skip rule would have dropped the conversion at the same price. It is the only bundle with a default.
- **`secret-scan`** reads long texts faster and finds the same tokens.
- **`lei-lookup`** returns `searched_name` for a search by name.
- **VAT text.** Nine KYB Complete and six KYB Essentials bundles said the VAT number is derived from the register when it never is, or have no VAT check. The text now says so, and the two UK bundles say that UK VAT numbers cannot be checked at present.
- **Manifests:** `email-validate` and `french-company-data` declare a field they return; `swiss-company-data` no longer declares a VAT number it never returns.
- **Design study:** `design/brand-kit/quiet-material/opening` pins the hash of `email-validate.yaml`, so its manifest hash is updated. Its pages are unchanged; its browser check was run again and gave the same measurements.
- **Zapier test snapshot:** `packages/zapier-strale/test/fixtures/schemas.json` follows the `email-validate` manifest. The package itself is unchanged; nothing to publish.
- **Website:** `DATABASE_ONLY_BUNDLES` is gone from `apps/web/src/lib/off-sale.ts`.

## The guard (`apps/api/src/db/solution-catalogue.integrity.test.ts`)

It reads every bundle in the repository and fails when:

- a step maps an input its tool does not declare (existing, now over all bundles on sale);
- a step reads the result of a step that has not finished when it starts, by the executor's own grouping;
- a step reads a result field the earlier tool's manifest does not declare.

One exception, checked by its own test: the VAT step in Austria, Germany, Ireland, Switzerland and the United Kingdom reads a VAT number the register does not return, and falls back to the number the caller sends. The guard trusts the manifests. It cannot see a field that is declared and never returned.

## Production: startup block 0196 (ledger M136)

Nothing else updates an existing bundle's steps or copy, so the block writes the four repairs, the default of `invoice-process` and the 15 VAT texts. Each bundle is one statement that writes only while the columns and the whole step list still are what production served on 24 December; otherwise the bundle is left whole and named in the outcome. It runs once (`index.ts` calls `runStartupMigrations` before the server accepts traffic; the block is in `BLOCKS`).

**After the deploy:** read the block's line in the boot log. It must say 5 bundles repaired and 15 texts corrected, with nothing "left alone". Then read the five bundles on the public API. If `invoice-process` is left alone, its currency step is skipped for callers who send no target currency. The manifests above need the usual sync to production for the new fields to show.

If the API crashes halfway through this block, the next boot names the bundles that were already repaired as "left alone", although their rows are right. Compare the rows with the catalogue before doing anything about it.

## With PR 1315 merged in (branch `claude/bundle-repairs-with-1315`)

PR 1315 sorts every input that a bundle maps into "names the subject" or "a setting", and runs a step with a missing input only when what is left names the subject. The repairs map four inputs it did not know, so a repository with only one of `package.json` and `requirements.txt` lost its dependency audit. `package_json`, `requirements_txt`, `licenses` and `endpoint_description` are now sorted as naming the subject, and the audit runs with either file. With neither, it is skipped and nothing is listed as missing.

## Texts narrowed on 31 December

Each new text was read against the tools as they are on `main` now. Six said more than the bundle does and were narrowed, in the catalogue and in block 0196:

- `api-quality-check`: the AI documentation is written for a spec of up to 10,000 characters; a longer one is refused by that check, not cut. What the validation reports is spelled out per OpenAPI version, and YAML is accepted again because `openapi-validate` now reads it.
- `pre-merge-check`: the AI review reads the first 12,000 characters of the diff.
- `pre-merge-check` and `repo-health-check` no longer promise to find deprecated packages. `dependency-audit` looks for a field that the npm registry does not send at that place, and PyPI has none, so it never flags one. That is an older fault of the tool and is not fixed here.
- `kyb-essentials-uk` and `kyb-complete-uk`: the sentence on UK VAT numbers now says GB, because Northern Ireland numbers (XI) are checked.

## Evidence

- `archive/receipts/2026-12-24-test-run-bundle-definition-repairs-before.json`: the route tests and the guard with the four old definitions put back.
- `archive/receipts/2026-12-24-test-run-bundle-definition-repairs.json`: the same tests on this branch.
- `archive/receipts/2026-12-24-test-run-bundle-definition-repairs-wide-summary.json`: every test file that reaches the changed files or scans the source, passed and failed per file. It replaces the full 3.5 MB record of that run, which never reached `main`.
- `archive/receipts/2026-12-24-test-run-bundle-definition-repairs-review-1.json`: round 1, the new tests on the code of ddb93198, on this branch, and the wide run.
- `archive/receipts/2026-12-24-test-run-bundle-definition-repairs-review-1-mutations.json`: faults planted in the new code.
- `archive/receipts/2026-12-24-test-run-bundle-definition-repairs-review-2.json`: round 2, the new tests on the code of b6f616ce and on this branch, and 43 faults planted in the new code. The full suite is in CI.

The route tests (`apps/api/src/routes/bundle-repairs.integration.test.ts`) run the catalogue's steps on both rails: all checks answering, one failing, none answering (free). Three bundles run their real tools with the network and the model replaced. The invoice-verify bundles run the real `invoice-validate`, and `invoice-process` the real `currency-convert`; their other tools are stubs. No paid or live call was made.

## Next

- **For Petter:** the pull request lists every changed text about VAT and company checks, old and new. The descriptions of the three UK bundles still promise a VAT check; they are not changed here.
- **After the manifest sync:** until `invoice-validate` is synced, production still lists `eu_compliant` as always present, so the check for missing guaranteed fields may report it for sellers outside the EU.
- **PR 1319 (Singapore):** until it is in, the Singapore register's name does not reach the screening steps and the name the caller typed is screened, as before.
- **PR 1315:** with only a diff, or an API spec without an endpoint, a bundle reads "completed" with the skipped checks marked in `steps`. PR 1315 decides how skipped checks are listed; its test of which bundles have mixed steps needs a look once both are on `main`.
- **For Petter or the coordinator:** `pre-merge-check` costs €0.32 also when only a diff is sent (two of five checks), and `api-quality-check` €0.50 without an endpoint (two of three). No price was changed.
- **Merging with PR 1315, which lands first:** its executor must be told which kind of input the new ones are (`package_json`, `requirements_txt`, `licenses`, `endpoint_description`), or `repo-health-check` skips the dependency audit when only one of the two files is sent. The merge with that answer and its tests is prepared on the branch `claude/bundle-repairs-with-1315`.
- **Merging with PR 1343, which lands after this one:** a company check now stops, unbilled, when the register gives no company record. The three Singapore definitions get that gate there; their live rows get it from block 0198. See `2026-12-24-company-bundle-needs-record.md`, "With PR 1331".
- **Follow-up, not in this branch:** the invoice bundles for EU countries (`invoice-verify-de`, `-fr` and so on) know which country the seller is in, because the caller picked that bundle, but do not send it to `invoice-validate`. An invoice that does not show its country is then checked as if the seller could be anywhere. Send the bundle's country as `vendor_country` when the invoice has none.
- **Follow-up, ledger:** the data file of block 0171 is declared outside its function, so the ledger hash does not cover it. Block 0196 had the same gap; it is closed here.
- **Not changed, found on the way:** `currency-convert` takes USD when it gets no source currency, so `invoice-process` converts from USD when the invoice's currency cannot be read (PR 1315 skips that step); inputs that no step reads (`invoice-verify-sg`: VAT number, domain, contact and invoice number; `invoice-verify-us`, `-ca` and `-au`: VAT number; `kyb-essentials-sg`: domain and contact); every live KYB Complete example sends a Swedish VAT number; `us-`, `au-` and `singapore-company-data` also declare a VAT number they never return (the Singapore manifest is being changed in PR 1319, so it is left alone here); `domain-security-check`'s example output uses field names the tools do not have; `maintenance_level` of the seven bundles is the usual value of the family, because the public API does not show it.
