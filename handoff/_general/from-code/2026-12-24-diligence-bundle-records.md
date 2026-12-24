Intent: two bundles say and do the same about company records: prospect-profile and enhanced-due-diligence.

Branch `claude/diligence-bundle-records`, on top of PR 1360 (which is on 1343, which is on 1315). Startup block 0199, ledger M139. No price changes.

## enhanced-due-diligence

- **The text** now says when the company register check runs (a UK company number is sent in `company_number`) and when it does not (no number). It also says that beneficial ownership covers UK companies. "Comprehensive", "a full … workflow", "full company due diligence" in the agent description and "Returns everything a compliance officer needs" are gone, because without a number there is no company record.
- **A number under another name** is refused with HTTP 400 on both rails, before any check or charge. The answer names the field that is read. This is the proposal in the note of PR 1343: refuse, do not map. The rule is `validateBundleInput` in `lib/x402-input-validation.ts` and concerns this bundle only.
  - Refused names, compared as lower-case letters only (so `org_number`, `orgNumber` and "org number" are the same): company_number, company_no, company_id, crn, uk_company_number, companies_house_number, number, company_registration_number, registration_number, registration_no, registered_number, reg_number, reg_no, org_number, org_no, organisation_number, organization_number. Also the number fields of our other company bundles: cvr_number, business_id, siren, enterprise_number, krs_number, oib, gemi_number, abn. A test compares that last group with the bundle definitions.
  - Not refused: `vat_number`, `vat` and `reference`, names that the bundle's own schema declares, and numbers inside another object. Any other unknown name is ignored as before, and the answer then says that no number was sent.
  - The rule says nothing when `company_number` holds a value. Empty text, null, `[]` and `{}` do not count as a value.
  - A wallet call that ran with `org_number` before the deploy and is sent again after it with the same Idempotency-Key gets this refusal instead of the stored answer, and is not charged again. On x402 the stored answer is still returned.
- **`country_code` goes to the UK tool.** On this branch the tool does not read it yet. PR 1357 does: it refuses a plain-digit number that comes with another country. `manifests/uk-company-data.yaml` declares the field, the Zapier package's test snapshot of that schema follows (no package code changed); the boot text sync publishes it.
- **The owners step gets the company number too**, as `$steps[0].company_number`: the number that the register step returned. The owners and the company record are then about the same company, also when the name sent is short. Without a number the step goes by name as before. For another country than the UK it still says that owners are covered for UK companies only. A number that the register step refuses stops the run before this step. The number is taken from the register step and not from the buyer because the two tools read it differently: with a UK number sent without its leading zeros, the register step finds the company, while the owners tool on main asks for the number as written and finds none. The mapping is right with or without PR 1365.
- **One rule in the executor had to follow.** A step was skipped only when all its inputs were missing. With the country always there, a run without a number would have called the UK tool, failed and stopped. `missingInputReason` now also skips a step that is left with settings only and nothing to look up. Compared over every step of every bundle and every combination of optional inputs (1,617 cases), the only other steps that change are in `web3-pre-tx-gate` and `web3-pre-trade`, both off sale: they no longer run a token check without a contract address.

Measured on the real wallet and x402 routes with stubbed tools:

| What is sent | Before | After |
|---|---|---|
| `org_number` and no `company_number` | charged €3.00 on the wallet, settled on x402, no register check | 400 on both, nothing charged, nothing run |
| no number | charged, says that no record was looked up | the same |
| `company_number`, register answers | charged, all four checks | the same, and the UK tool also gets the country |
| `company_number` with 8 digits and country SE | UK tool called without the country, charged €3.00 on the wallet, settled on x402 | on this branch the same; with PR 1357 merged in: the tool refuses, the run stops, nothing charged or settled |

## prospect-profile: no gate, and why

The buyer sends a company name and a website. Three of the four checks (technology, SEO, domain) read the website and need no company record. The fourth is the SEC register, which holds only companies that file with the SEC. A gate would refuse most sales prospects, although the three website checks could answer. The SEC lookup is also 5 of the 43 cents that the four tools cost together. This differs from the bundles in PR 1343, which are sold on the company record itself.

What did not fit was the text, which promised SEC data without a condition. It now says that SEC data comes when the company is registered with the SEC, that the other three checks run without it, and that the price is the same. `BUNDLES_WITHOUT_RECORD_GATE` holds this reason.

## Greek bundles

The example number was a branch of a bank. It is now 296601000, HELLENiQ ENERGY Holdings S.A., in `kyb-essentials-gr`, `kyb-complete-gr` and `invoice-verify-gr`. Confirmed without the register key:
- The listed company prints it as its General Commercial Register number on its [financial report for 2025](https://www.helleniqenergy.com/sites/default/files/xbrl-htmls/2026-02/213800yubjmzyr1sng35-2025-12-31-env2.html), dated February 2026.
- The register's answer of 13 May 2026, recorded in `apps/api/docs/v1-identity-coverage-matrix-2026-05-13.md`, says active and not a branch. The tool's scheduled known-answer test asks for the same.
- The register was not asked again today.

## Why prospect-profile costs €0.54 live and €1.80 in the file

Nothing was changed. The live price is a computed one: `lib/solution-pricing.ts` sets a bundle's price to the sum of its tools' prices times a markup, rounded up. The four tools cost 5, 3, 30 and 5 cents today, 43 together. The markup for `data-lookup` is 1.25, which gives 53.75, so 54. That code was added on 2026-04-11 and run over all 101 bundles the same day; it also runs when an admin changes a tool's price. The audit of 2026-04-08 still saw €1.80. `db/seed-solutions.ts` leaves live prices alone, so the file kept 1.80. The live `component_sum_cents` says 140, the file's value, because the seed script does write that column. When exactly the live price changed is not in the repository, only that it was 54 on 2026-10-26.

So a price change of any of the four tools recomputes this bundle too, and running the seed script with `--allow-price-changes` would raise it to €1.80. Which price is right is not decided here.

## Block 0199

Eleven values in five bundles, each written only while it still is the text or value read from the public API on 2026-12-24: two descriptions, two long descriptions, one agent description, one field text, two step inputs, three example numbers. The register step input also needs the gate of block 0198 to be there. After the deploy the boot log must say `0199_diligenceBundleRecords: changed: …` with all eleven. Values it "left alone" are named and need a look.

## For whoever merges

Trial merges against the heads of 2026-12-24. This branch adds no conflict beyond those that PR 1360 already has:

| PR | Conflicts |
|---|---|
| 1315 | none |
| 1324 | `au-company-data.ts`, `bundle-subject.billing.integration.test.ts` |
| 1331 | merged into the branch `claude/bundle-records-with-1331-1364`, see below |
| 1339, 1351, 1358, 1365 | the four startup-block lists |
| 1343 | none |
| 1357 (at `b9c24949`) | imports in `slovenian-company-data.ts` and `uk-company-data.ts` (keep both sides), `startup-migration-0146.test.ts` |

The startup-block lists are `startup-migrations.ts`, `.ledger.json`, `.test.ts` and `run-policy.ts`: keep every block, in number order, and the highest number in the test.

**PR 1331** goes in before PR 1343, 1360 and this one. The branch `claude/bundle-records-with-1331-1364` is this PR's head 67462ddf with PR 1331 merged in, by way of the same merges for PR 1343 and PR 1360. The merge steps are in `2026-12-24-company-bundle-needs-record.md`, "With PR 1331".

- An earlier version of this note said that three `invoice-verify` bundles are charged without a company record. That was wrong: they are the three Singapore bundles (`kyb-essentials-sg`, `kyb-complete-sg`, `invoice-verify-sg`), and only their definitions in PR 1331 lacked the gate. Block 0198 gives it to the live rows. The failures began at PR 1343, not at PR 1360, and are settled there.
- **Only this branch needed one more change.** `missingInputReason` here also skips a step left with settings only. With PR 1331's rule for a required input behind it, `pre-merge-check` with a `use_case` and no `licenses` said "All required inputs were not provided". The executor now names the missing input when the tool requires one: "The input 'licenses' was not provided". What is skipped, run or charged does not change.
- The test that starts from the production rows now runs block 0199 as well: all three on one boot, one per release, a restart, and the repairs last. Every row ends as defined, block 0199 leaves nothing alone, and no company check is charged without a record. No block was changed.
- The ledger notes of six columns name both M136 and M139.

The country has its effect only with PR 1357, whichever merges first. During the deploy an old instance can read the new step input and, for a run without a number, call the UK tool, which fails: that run stops and is not charged.

## Not in this change

- Follow-up: give `website-to-company` the company name in the name field of the register step.
- Follow-up: compare the name found with the name asked for in `uk-companies-house-officers` and `beneficial-ownership-lookup` (PR 1365).
- `brazilian-company-data`, `annual-report-extract` and `business-license-check-se` (all off sale) still read numbers with the old pattern.
- `prospect-profile` is still charged when only `domain-reputation` answers, also when that answer says that the domain does not resolve. x402 answers list failed checks but have no status that says "partial", for any bundle.

## Tests

Receipts are in `archive/receipts/2026-12-24-test-run-diligence-bundle-records-*.json`; those of this PR alone end in `-round-2`. The two that end in `-before` are from the first round and ran that round's tests against the code of PR 1360: 5 of 22 route tests and 1 of 4 block tests fail there.

With PR 1331 merged in: `with-1331.json` (the three blocks from the production rows, 6 pass) and `with-1331-routes.json` (the repaired bundles on both rails, 37 pass). 171 related test files and 30 with a database passed too.

35 single changes were made to the code, one at a time, and each made a test fail: three in the executor's skip rule, eleven in the input rule, one in each of the two routes, three in the catalogue's step inputs, and sixteen in the block (each guard, the ledger check and the list of steps). Other lines were not tested this way.
