Intent: a company check costs nothing when the company register gave no company record, whatever else the buyer sent.

**The fault.** A bundle runs on after its register step fails, and one answer from any other step was enough to charge the full price. Measured on the real wallet and x402 routes, with this branch's bundle definitions, every tool stubbed and the register failing:

| Charged in full, no company record | Bundles |
|---|---|
| With only the required details | `vendor-onboard`, `vendor-risk-assess`, `prospect-profile`, `enhanced-due-diligence`; `kyb-essentials` for at, ca, ch, de, es, ie, us; `kyb-complete` and `invoice-verify` for the same seven and fr, no, uk |
| Only when optional details are sent (VAT number, domain, bank or sender details) | `kyb-essentials` for be, fi, fr, gr, hr, no, pl, se, uk; `kyb-complete` and `invoice-verify` for au, be, fi, gr, hr, pl, se |
| Only with a `vat_number` that their input list does not mention | `kyc-sweden`, `kyc-norway`, `kyc-finland` |
| Never | `verify-us-company`, `kyb-essentials-au` |

The dk, it, nl and pt bundles had the fault too, but are off sale. The three sg bundles exist only in the database, so they were not measured.

**The fix.** The register step has a gate on the identifier that the tool puts in every record (`COMPANY_RECORD_FIELD` in `db/kyb-solution-builders.ts`). Without it the run stops, no other tool is called, neither rail takes payment, and the buyer reads why. A record that lacks its name or other fields still counts. `gateTrips` now treats a missing field as null. Block 0198 (ledger M138, run once) writes the same gate to the live rows, off-sale and sg bundles included. On 24 December the public catalogue listed 61 of its 74 bundles, each with its register as first step, alone.

`enhanced-due-diligence`: the UK company number is optional. A sent number that gives no record stops the run, unbilled. With no number sent, the run goes on and costs its price as before, and the register step says: "No company number was sent, so the company record was not looked up in the register. The other checks used the company name you sent." Its gate has an extra field for that, `without_input`. A gate without the field trips when its step had nothing to run on. A test allows the field only where the buyer may leave out everything the register needs; that is this bundle alone. An empty text counts as sent, so it stops the run.

`vendor-onboard`: the Swedish lookup now refuses a number that is not a Swedish organisation number before any call. It checks the check digit and digits 3 and 4. About one in ten random ten-digit numbers still passes. Numbers starting with 302 pass without the check-digit test, because no source we found documents one for them. So a mistyped 302 number can return another organisation, and be charged; the tool's limitation now says to compare the name. The boot text sync publishes it.

**Left without a gate: `prospect-profile`.** Its SEC lookup is one of four equal checks that run at the same time. Found and not fixed here:
- It charges its full price when only `domain-reputation` answers. Measured with stubs: register, `tech-stack-detect` and `seo-audit` failing, and a reputation answer saying that the domain does not resolve. The wallet and x402 both charged.
- Without a record, the wallet answer has status "partial" and lists `us-company-data` as failed. The x402 answer lists the failure but has no status field, for any bundle.
- Its description promises the register part: "SEC data", "pulls SEC EDGAR filing data". A company outside the SEC register never gets that.

**Also found, not fixed: `enhanced-due-diligence` can return the wrong company.** It takes any country, but sends the number to the UK register only, and `findCompanyNumber` in `uk-company-data.ts` takes the first 6 to 8 digits it finds. The Swedish number 556703-7485 is looked up as UK company 00556703. The gate does not help when such a UK company exists.

**What changes for buyers.** A US bundle now refuses, unbilled, a private company that is not in the SEC register; before, it charged for the other checks.

**For whoever merges next:**
- PR 1331 defines the three sg bundles without a gate, so `company-record-gate.test.ts` and `company-bundle-record.pglite.test.ts` fail until each of the three register steps gets `gateCondition: recordGate("uen")`. Both pass with it, tried on a local merge. It conflicts in the four startup-block lists named under 1339 (keep both), and in `manifest.json` and `verification.json` in `design/brand-kit/quiet-material/opening`, because both change a tool manifest hashed there. Regenerate those: run that folder's `build.mjs`, then `verify.mjs`.
- The website reads `solution-catalogue.ts` and `kyb-solution-builders.ts` as source, so neither may import anything.
- PR 1324: one conflict, on the German stub line in `bundle-subject.billing.integration.test.ts` (keep its directors and our `company_id`). Its `bundle-name-gap.billing.integration.test.ts` expects a charge while the register is down, so most of it fails on the merged code. Seeding its steps with `gateCondition: null` makes it pass, tried on a local merge of its head 70d4742e (119 pass). With both in, a typed name is no longer screened in the gated bundles while the register is down.
- PR 1339 (block 0197, M137): keep both blocks in number order in the four lists: `lib/startup-migrations.ts`, `lib/startup-migrations.ledger.json`, `lib/startup-migrations.test.ts` and `startup-migrations/run-policy.ts`.
- PR 1337 merges cleanly.

**After the deploy.** The boot log line `0198_companyRecordGate` must say 74 checks stop unbilled. If it names bundles as "left alone", their live steps are not as expected: look at each one.

**Not in this change.** The `strale-mcp` README uses two Swedish example numbers that fail the check digit (5591674668, 5568401925). Its next release needs a valid number.

Receipts: `archive/receipts/2026-12-24-test-run-company-bundle-needs-record-before.json` (the old comparison put back: 5 of 6 fail), `…-needs-record-round-2.json` (6 pass). For `enhanced-due-diligence`: `…-round-3-before.json` (4 of 12 fail), `…-round-3.json` (12 pass), `…-block-0198-round-3.json` (3 pass). The others are from earlier versions of this branch.
