Intent: a company check costs nothing when the company register gave no company record, whatever else the buyer sent.

**The fault.** A bundle runs on after its register step fails, and one answer from any other step was enough to charge the full price. Measured on the real wallet and x402 routes, with this branch's bundle definitions, every tool stubbed and the register failing:

| Charged in full, no company record | Bundles |
|---|---|
| With only the required details | `vendor-onboard`, `vendor-risk-assess`, `prospect-profile`, `enhanced-due-diligence`; `kyb-essentials` for at, ca, ch, de, es, ie, us; `kyb-complete` and `invoice-verify` for the same seven and fr, no, uk |
| Only when optional details are sent (VAT number, domain, bank or sender details) | `kyb-essentials` for be, fi, fr, gr, hr, no, pl, se, uk; `kyb-complete` and `invoice-verify` for au, be, fi, gr, hr, pl, se |
| Only with a `vat_number` that their input list does not mention | `kyc-sweden`, `kyc-norway`, `kyc-finland` |
| Never | `verify-us-company`, `kyb-essentials-au` |

The dk, it, nl and pt bundles had the fault too, but are off sale. The three sg bundles had no definition when this was measured; PR 1331 adds them. Without a gate they have the same fault: with the register down and the optional details sent, both rails charge in full.

**The fix.** The register step has a gate on the identifier that the tool puts in every record (`COMPANY_RECORD_FIELD` in `db/kyb-solution-builders.ts`). Without it the run stops, no other tool is called, neither rail takes payment, and the buyer reads why. A record that lacks its name or other fields still counts. `gateTrips` now treats a missing field and blank text as null. Block 0198 (ledger M138, run once) writes the same gate to the live rows, off-sale and sg bundles included. On 24 December the public catalogue listed 61 of its 74 bundles, each with its register as first step, alone.

`enhanced-due-diligence`: the UK company number is optional. A sent number that gives no record stops the run, unbilled. With no number sent, the run goes on and costs its price as before, and the register step says: "No `company_number` was sent, so the company record was not looked up in the UK company register. The other checks used the company name you sent." When a sent number gives no record, the reason says that this check asks the UK register only. Its gate has an extra field for that, `without_input`. A gate without the field trips when its step had nothing to run on. A test allows the field only where the buyer may leave out everything the register needs; that is this bundle alone. An empty text counts as sent, so it stops the run.

**A register that answers without a record.** Many register tools turned an HTTP 200 with `{}`, `[]` or a maintenance message into a company: identifier "", name "Unknown", status "active", or the number the buyer typed. Run on the version reviewed in round 1 (049f7c0d) with a stubbed register, 22 tools sold such a record: au, ca, hr, dk, nl, ee, fi, fr, gr, ie, it, lv, lt, no, pl, pt, sg, sk, si, ch, uk and us. cz crashed, so it was not charged. All now take the identifier from the register's answer through `capabilities/lib/register-record.ts`, and fail as an unbilled register fault without it. It counts for the circuit breaker and the quality floor. Swedish, Belgian, German and Spanish already refused, and the test covers them too. Read only, no fault seen: Austrian and Japanese. A record with a number but no name still counts, with `company_name: null`. The recorded register answers in `capabilities/__fixtures__/registry-status` were saved without the company number, so `test-helpers/register-answers.ts` puts a made-up one back in the tests that use them.

- **nl, it, pt** (off sale as bundles): the number comes from the vendor's own answer. When it holds no register number but does hold a VAT number, that VAT number stands in, as before for Luxembourg and Malta.
- **Croatia:** a real company cannot stop here for lack of an `mbs`. The register's own API documentation (https://sudreg-data.gov.hr/api/javni/dokumentacija/open_api, read 2026-12-24) calls MBS the natural primary key of its subjects. The OIB is the number that can be missing.

`vendor-onboard`: the Swedish lookup now refuses a number that is not a Swedish organisation number before any call. It checks the check digit and digits 3 and 4. About one in ten random ten-digit numbers still passes. Numbers starting with 302 pass without the check-digit test, because no source we found documents one for them. So a mistyped 302 number can return another organisation, and be charged; the tool's limitation now says to compare the name. The boot text sync publishes it.

**Swedish numbers, main against this branch.** 1,142 cases: 21 kinds of number (companies, authorities, municipalities, associations, estates, sole traders, 302 numbers) in 52 ways of writing, and foreign numbers. Every difference was read:
- Main right, branch refuses: only a VAT number written without SE and without a hyphen whose twelve digits can be two different numbers. In the list that was one constructed sole trader born in 1919. Main's guess was right there and wrong for the other reading. With SE or a hyphen it is read.
- Main wrong, branch right: a century in front without a hyphen (`165567037485`), and a phone number before the number.
- Main wrong, branch refuses: three more of those twelve-digit numbers that can be read two ways, a wrong check digit, more than ten digits, and 22 foreign numbers.
- Main refused, branch right: `SE 556703 7485 01`.
- Wrong in both: a mistyped 302 number, see above.
- The first version of this branch refused authority VAT numbers (`SE202100548901`) and a number after a date. Both work again.
- Refused in both: a dot, slash or long dash between the parts, and a space between them inside a sentence.

**Left without a gate: `prospect-profile`.** Its SEC lookup is one of four equal checks that run at the same time. Found and not fixed here:
- It charges its full price when only `domain-reputation` answers. Measured with stubs: register, `tech-stack-detect` and `seo-audit` failing, and a reputation answer saying that the domain does not resolve. The wallet and x402 both charged.
- Without a record, the wallet answer has status "partial" and lists `us-company-data` as failed. The x402 answer lists the failure but has no status field, for any bundle.
- Its description promises the register part: "SEC data", "pulls SEC EDGAR filing data". A company outside the SEC register never gets that.

**Also found, not fixed: `enhanced-due-diligence` can return the wrong company.** It takes any country, but sends the number to the UK register only, and `findCompanyNumber` in `uk-company-data.ts` takes the first 6 to 8 digits it finds. The Swedish number 556703-7485 is looked up as UK company 00556703. The gate does not help when such a UK company exists. A separate pull request fixes it, together with the same fault in the other register tools (branch `claude/uk-company-number-exact`). It touches many of the same tool files as this one.

**Proposal, not built: a number sent under another name.** `enhanced-due-diligence` ignores `registration_number`, `org_number`, `companyNumber` or `number`, and runs without the register check. Its text now names the field, but the buyer has paid by then. Cheapest fix: one more rule in `validateX402Input` (`lib/x402-input-validation.ts`), which both rails already call before any charge. When a declared field is empty and a well-known other name for it was sent, answer 400: "You sent `org_number`; this check reads `company_number` (UK company number)." Refuse and do not map: an `org_number` is usually not a UK number. It needs a short fixed list of names per field, and the rule must stay silent for a field that the schema itself declares.

**What changes for buyers.** A US bundle now refuses, unbilled, a private company that is not in the SEC register; before, it charged for the other checks.

**For whoever merges next:**
- **PR 1331 is merged into this branch already** (its head with PR 1315, 7fd0c9f1); see "With PR 1331" below for what changed and for the merge steps.
- The website reads `solution-catalogue.ts` and `kyb-solution-builders.ts` as source, so neither may import anything.
- PR 1324: one conflict, on the German stub line in `bundle-subject.billing.integration.test.ts` (keep its directors and our `company_id`). Its `bundle-name-gap.billing.integration.test.ts` expects a charge while the register is down, so most of it fails on the merged code. Seeding its steps with `gateCondition: null` makes it pass, tried on a local merge of its head 70d4742e (119 pass). With both in, a typed name is no longer screened in the gated bundles while the register is down.
- PR 1339 (block 0197, M137): keep both blocks in number order in the four lists: `lib/startup-migrations.ts`, `lib/startup-migrations.ledger.json`, `lib/startup-migrations.test.ts` and `startup-migrations/run-policy.ts`.
- PR 1337 merges cleanly.

## With PR 1331

PR 1331 goes to `main` before this one. It gives the three sg bundles (`kyb-essentials-sg`, `kyb-complete-sg`, `invoice-verify-sg`) a definition, written before the record gate existed. The branch `claude/bundle-records-with-1331` is this PR's head d5a155c5 with 7fd0c9f1 merged in.

- **Definitions:** the register step of the three has `gateCondition: recordGate("uen")`. Without it they were charged in full on both rails with the register down.
- **Production would have had the gate.** Only the definitions lacked it. Block 0198 names the three sg bundles and writes the gate to the live rows, and block 0196 neither creates a row nor touches a gate. `routes/company-bundle-record-after-boot.pglite.test.ts` starts from the rows as production holds them, plans and records the blocks as the runner does, and compares every row with its definition: both blocks on one boot, the repairs on one boot and the gates on the next, a restart after that, and the gates first. Each time 0196 and 0198 leave nothing alone, all 74 bundles are gated, and none is charged on either rail with its register down. The one other bundle with a register step is `prospect-profile` (above). Neither block was changed.
- **Between the two releases** the sg bundles, like the other 71, are still charged without a record. That is today's behaviour, not a new fault.
- **`bundle-repairs.integration.test.ts`:** its stub registers answered without a company number, which is what the gate stops. They now return one, as a real record does. One expectation changed: with the Singapore register down, the bank code check is skipped instead of failed, because no other check runs any more. A second case was added in which every other check could answer: still nothing is charged.
- **`startup-migration-0198.pglite.test.ts`:** its hand-written sg rows are gone, because the definitions now supply them. It expects the same as before.
- **`verification.json`** of the opening study: built and checked again in the browser. Only the manifest hash differs.

**Merge steps.** Pull requests land as one squash commit, which Git does not recognise as the branch it came from. So `main` conflicts with a branch that already holds that work, in seven files here. Before each PR in the order 1315, 1331, 1343, 1360, 1364 (from 1331 on), run this on its branch, with N the PR that landed just before it and S that PR's squash commit on `main`:

```
git fetch origin main && git fetch origin "pull/$N/head" && H=$(git rev-parse FETCH_HEAD)
git merge "$H"          # brings what was added there since
git merge "$S^"         # main just before S
test "$(git merge-tree --write-tree "$S^" "$H")" = "$(git rev-parse "$S^{tree}")" || echo STOP
git merge -s ours "$S"  # records S, changes no file
git merge origin/main
```

The `test` line proves that S holds exactly what H holds, so nothing is lost by keeping our side. On STOP, merge S normally and resolve it by hand. Never use `-s ours` without that line. The whole order was tried in a throwaway clone with other commits on `main` in between: no conflicts, and `main` ended with exactly the prepared files.

Before the steps, move each PR branch forward to its prepared merge: 1331 to 7fd0c9f1 (`claude/bundle-repairs-with-1315`), 1343 to `claude/bundle-records-with-1331`, 1360 to `claude/bundle-records-with-1331-1360`, 1364 to `claude/bundle-records-with-1331-1364`. Each is a plain fast-forward. It changes the head, so the approval has to be given again for the merge commit.

**After the deploy.** The boot log line `0198_companyRecordGate` must say 74 checks stop unbilled. If it names bundles as "left alone", their live steps are not as expected: look at each one. After a boot that stopped halfway it can say "already has this gate: N" instead; those are fine.

**Not in this change.** The `strale-mcp` README uses two Swedish example numbers that fail the check digit (5591674668, 5568401925). Its next release needs a valid number.

Receipts, all in `archive/receipts/2026-12-24-test-run-company-bundle-needs-record-…`, latest round. Before = the new tests on the code of 049f7c0d:
- Both rails: `round-4-before.json` (10 of 17 fail), `round-4.json` (17 pass).
- Every register tool with an empty answer: `registers-before.json` (94 of 184 fail), `registers.json` (184 pass).
- Swedish numbers: `swedish-numbers-before.json` (7 of 32 fail), `swedish-numbers.json` (32 pass).
- Block 0198 on the real schema: `block-0198-round-4.json` (4 pass).
- With PR 1331: `with-1331-before.json` (the three sg definitions without their gate: 4 of 5 fail), `with-1331.json` (5 pass), `with-1331-routes.json` (the repaired bundles on both rails, 37 pass). On 49d3e5e3, 170 related test files and 30 with a database passed; `packages/zapier-strale` was left to CI.

The others are from earlier versions of this branch.

## A record with a name and no number, 31 December

Main's own tests showed that `registerIdentifier` refused too much. An answer that names a company but leaves out its number is now a record: the register tool returns it with null for the number, and never with the number the buyer typed. Only an answer with neither is refused.

- **Bundles** still stop, unbilled, on such a record, because their other checks read the number. The buyer gets the record. The reason now says "gave us no complete company record", which is true for an empty answer and for this one.
- **Latvia** still refuses it, with its own reason. The insolvency, liquidation, suspension and officer entries are looked up by the number, so a company in insolvency would read as clean.
- **Reliability levels** of the number fields stay `guaranteed`: no register has been seen to leave one out. `guaranteed` says that the field is always there, not that it always has a value. The manifests therefore allow null in the output schema for every name and number that a tool can return as null, as the French and German ones already did (23 manifests). `register-record.test.ts` holds each of them to what the tool returns.
- **One fixture changed:** the Polish record in `output-field-reliability.test.ts` had neither name nor number in one of its cases. The header of a KRS extract holds the number (`numerKRS`); the fixture now has it too.
- **`invoice-validate`:** a French VAT number with a letter that is not allowed (FROI123456789) was taken for a possible Mexican tax number and not checked. A Mexican number holds a date after its letters, so that shape now needs a real month and day.
