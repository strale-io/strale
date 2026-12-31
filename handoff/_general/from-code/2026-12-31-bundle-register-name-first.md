Intent: two bundles look for the company that the register named, not for the text the buyer typed.

Branch `claude/bundle-register-name-first`, on top of `claude/bundle-missing-name`. Startup block 0214, ledger M152. No price change. No customer text changed.

## The fault

`vendor-onboard` and `enhanced-due-diligence` have a register step that gives the company's name, but their later checks took `company_name` from the buyer. With another company's name or a register number typed there, the checks looked for that, found nothing, and the run was charged as a clean one.

## Now

| Bundle | Checks that take the register's name first |
|---|---|
| `vendor-onboard` | sanctions |
| `enhanced-due-diligence` | owners, sanctions, adverse media |

- The input is `$steps[0].company_name`, as in the country bundles. `resolveInputRef` falls back on the typed `company_name` when the register step did not run or gave no name (null, missing or blank).
- A register without a name: `missingNameGate` decides as before. A typed number stops the run, uncharged; a typed name is used.
- `enhanced-due-diligence` without `company_number`: the register is not asked, and the three checks use the typed name, as before.
- The answer shows the name that was used: `query` in the sanctions and adverse media results, `company_name` in the owners result.

## What the buyer sees change

- `vendor-onboard`: `query` in the sanctions result is the registered name, not the typed one, and the result can differ.
- `enhanced-due-diligence` with a UK number: the same for sanctions and adverse media. The owners were already looked up by the register's number; for a country other than the UK that result repeats the name it got.
- A trade name typed next to a number is no longer looked for when the register gives the registered name. To check it as well, run `sanctions-check` with it.

## Other bundles

No other bundle has a company register step followed by a check on the typed name: `company-bundle-record.pglite.test.ts` runs all 74 with a wrong name and with a number, and compares the name that each check got. These bundles screen a typed name for sanctions and have no company register step, so there is no other name to use: `customer-risk-screen`, `defi-risk-check`, `crypto-counterparty-kyb`, `token-project-dd`, `web3-counterparty-kyb`, `web3-counterparty-dd`, `web3-pre-tx-gate`. `web3-vasp-check` is related but not the same: it searches the EU list of crypto firms by the typed name, which can give several firms or none, and screens the typed name. Not changed here. The PEP check on `contact_name` in `kyb-complete-*` is about a person the buyer names.

## Block 0214

Four step inputs, each written only while it is exactly the old one and the bundle still starts with its register. It sets `solutions.updated_at` for a bundle with a changed step (`solution_steps` has no such column). Once only. It runs after block 0199, whose owners input is the old one here. After the deploy the boot log must say `0214_bundleRegisterNameFirst: changed: …` with all four; a step it "left alone" is named and needs a look.

## Tests corrected

The test of block 0197 derives the four paused Swedish bundles from "the sanctions check reads the lookup". That is now true of `vendor-onboard` too, which was not paused because the buyer sends a name as well. The test now says so: the name comes from the lookup only. The list and the block are unchanged.

The test of block 0199 passed when only its first update lacked `updated_at`, because later updates stamped the same bundle. A new test writes each of the nine bundle values on its own and checks the time. The block itself is unchanged. Its two step inputs do not set a time: they are written together with the texts of the same bundle.

## Evidence

`archive/receipts/2026-12-31-test-run-register-name-first-*.json`: `before` is the new test on the old steps (two of 39 fail, naming the four checks), the others are this branch. Planted faults, one at a time: no `updated_at` in each of the five updates of block 0199 and in block 0214, each guard of block 0214 left out, and each of the four inputs set back. All were caught, one of them only after a test was added (the guard on the bundle's name).
