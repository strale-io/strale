Intent: two bundles say and do the same about company records: prospect-profile and enhanced-due-diligence.

Branch `claude/diligence-bundle-records`, on top of PR 1360 (which is on 1343, which is on 1315). Startup block 0199, ledger M139. No price changes.

## enhanced-due-diligence

- **The text** now says when the company register check runs (a UK company number is sent in `company_number`) and when it does not (no number). It also says that beneficial ownership covers UK companies. "Comprehensive", "a full … workflow" and "Returns everything a compliance officer needs" are gone, because without a number there is no company record.
- **A number under another name** (`org_number`, `registration_number`, `companyNumber`, `number` and spellings of these) is refused with HTTP 400 on both rails, before any check or charge. The answer names the field that is read. This is the proposal in the note of PR 1343: refuse, do not map. The rule is `validateBundleInput` in `lib/x402-input-validation.ts` and concerns this bundle only. It says nothing when `company_number` is there, or for a name that the bundle's own schema declares.
- **`country_code` goes to the UK tool.** On this branch the tool does not read it yet. PR 1357 does: it refuses a plain-digit number that comes with another country. `manifests/uk-company-data.yaml` declares the field, the Zapier package's test snapshot of that schema follows (no package code changed); the boot text sync publishes it.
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

Nine values in five bundles, each written only while it still is the text or value read from the public API on 2026-12-24: two descriptions, two long descriptions, one field text, one step input, three example numbers. The step input also needs the gate of block 0198 to be there. After the deploy the boot log must say `0199_diligenceBundleRecords: changed: …` with all nine. Values it "left alone" are named and need a look.

## For whoever merges

Trial merges against the heads of 2026-12-24. This branch adds no conflict beyond those that PR 1360 already has:

| PR | Conflicts |
|---|---|
| 1315 | none |
| 1324 | `au-company-data.ts`, `bundle-subject.billing.integration.test.ts` |
| 1331 | the four startup-block lists, `design/brand-kit/quiet-material/opening/verification.json` |
| 1339, 1351, 1358 | the four startup-block lists |
| 1357 | imports in `slovenian-company-data.ts` and `uk-company-data.ts` (keep both sides), `startup-migration-0146.test.ts` |

The startup-block lists are `startup-migrations.ts`, `.ledger.json`, `.test.ts` and `run-policy.ts`: keep every block, in number order, and the highest number in the test.

The country has its effect only with PR 1357, whichever merges first. During the deploy an old instance can read the new step input and, for a run without a number, call the UK tool, which fails: that run stops and is not charged.

## Not in this change

- `website-to-company` passes a company name in `company_number`.
- `uk-companies-house-officers` takes the first hit of a name search without comparing the name.
- `brazilian-company-data`, `annual-report-extract` and `business-license-check-se` (all off sale) still read numbers with the old pattern.
- `beneficial-ownership-lookup`, as `enhanced-due-diligence` calls it, searches by name and takes the first active or first hit without comparing the name.
- `prospect-profile` is still charged when only `domain-reputation` answers, also when that answer says that the domain does not resolve. x402 answers list failed checks but have no status that says "partial", for any bundle.

## Tests

Receipts are in `archive/receipts/2026-12-24-test-run-diligence-bundle-records-*.json`. The two that end in `-before` ran the new tests against the code of PR 1360: 5 of 22 route tests and 1 of 4 block tests fail there. With the change all pass. The executor rule, the input rule and the block were also tested by breaking each condition once; every break made a test fail.
