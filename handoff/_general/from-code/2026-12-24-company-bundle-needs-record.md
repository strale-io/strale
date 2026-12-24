Intent: a company check costs nothing when the company register gave no company record, whatever else the buyer sent.

**The fault.** A bundle runs on after its register step fails, and one answer from any other step was enough to charge the full price. Measured on the real wallet and x402 routes, with this branch's bundle definitions, every tool stubbed and the register failing:

| Charged in full, no company record | Bundles |
|---|---|
| With only the required details | `vendor-onboard`, `vendor-risk-assess`, `prospect-profile`, `enhanced-due-diligence`; `kyb-essentials` for at, ca, ch, de, es, ie, us; `kyb-complete` and `invoice-verify` for the same seven and fr, no, uk |
| Only when optional details are sent (VAT number, domain, bank or sender details) | `kyb-essentials` for be, fi, fr, gr, hr, no, pl, se, uk; `kyb-complete` and `invoice-verify` for au, be, fi, gr, hr, pl, se |
| Only with a `vat_number` that their input list does not mention | `kyc-sweden`, `kyc-norway`, `kyc-finland` |
| Never | `verify-us-company`, `kyb-essentials-au` |

The dk, it, nl and pt bundles had the fault too, but are off sale. The three sg bundles exist only in the database, so they were not measured.

**The fix.** The register step has a gate on the identifier that the tool puts in every record (`COMPANY_RECORD_FIELD` in `db/kyb-solution-builders.ts`). Without it the run stops, no other tool is called, neither rail takes payment, and the buyer reads why. A record that lacks its name or other fields still counts. `gateTrips` now treats a missing field as null. Block 0198 (ledger M138, run once) writes the same gate to the live rows, off-sale and sg bundles included. On 24 December the public catalogue listed 60 of its 73 bundles, each with its register as first step.

`vendor-onboard`: the Swedish lookup now refuses a number that is not a Swedish organisation number before any call. It checks the check digit and digits 3 and 4. About one in ten random ten-digit numbers still passes. Numbers starting with 302 pass without the check-digit test, because no source we found documents one for them.

**Left without a gate; still charge without a company record. Someone has to decide what they promise:**
- `enhanced-due-diligence`: the UK company number is optional, so a gate would refuse every company that has none.
- `prospect-profile`: the register runs at the same time as the other steps, and the bundle is a sales profile of a website.

**What changes for buyers.** A US bundle now refuses, unbilled, a private company that is not in the SEC register; before, it charged for the other checks.

**For whoever merges next:**
- PR 1331 defines the three sg bundles without a gate, so `company-record-gate.test.ts` fails until each register step gets `gateCondition: recordGate("uen")`.
- The website reads `solution-catalogue.ts` and `kyb-solution-builders.ts` as source, so neither may import anything.
- PR 1324: one conflict, on the German stub line in `bundle-subject.billing.integration.test.ts` (keep its directors and our `company_id`). Its `bundle-name-gap.billing.integration.test.ts` expects a charge while the register is down, so most of it fails on the merged code. Seeding its steps with `gateCondition: null` makes it pass, tried on a local merge. With both in, a typed name is no longer screened in the gated bundles while the register is down.
- PR 1339 (block 0197, M137): keep both blocks in number order in the list, the ledger and the test.

**After the deploy.** The boot log line `0198_companyRecordGate` must say 73 checks stop unbilled. If it names bundles as "left alone", their live steps are not as expected: look at each one.

**Not in this change.** The `strale-mcp` README uses two Swedish example numbers that fail the check digit (5591674668, 5568401925). Its next release needs a valid number.

Receipts: `archive/receipts/2026-12-24-test-run-company-bundle-needs-record-before.json` (the old comparison put back: 5 of 6 fail), `…-needs-record-round-2.json` (6 pass), `…-block-0198-round-2.json` (3 pass). The two without `round-2` are from before the gate map moved.
