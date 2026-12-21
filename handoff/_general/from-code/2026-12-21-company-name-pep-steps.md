Intent: audit item 3, part one. Stop the older bundles from running the PEP check on a company's name.

## What changed

- Five live bundles (kyc-sweden, kyc-norway, kyc-finland, verify-us-company,
  enhanced-due-diligence) and the unserved kyc-denmark passed the company name
  to pep-check. A PEP is a person, so the step could only match someone who
  shares the company's name. The buyer paid a vendor call for it, and the copy
  said "PEP check" although no person had been screened.
- `db/solution-catalogue.ts` drops those six steps, renumbers what follows,
  removes "PEP" from their copy and their example output, and takes 5 cents out
  of each component sum. The prices stay the same.
- Block 0161 makes the same change to production in one statement for the
  steps and one guarded UPDATE per bundle for the copy. It runs once.
- New guards in `seed-solutions.test.ts`: no bundle may feed a company name to
  pep-check, and a bundle whose copy names a PEP check must contain one.
- The kyb-complete bundles are unchanged: their pep-check screens the optional
  `contact_name`, which is a person.

## Evidence

- Fail-before: `archive/receipts/2026-12-21-test-run-company-name-pep-steps-before.json`
  (2 failures against the origin/main catalogue).
- After: `archive/receipts/2026-12-21-test-run-company-name-pep-steps-after.json`
  (338 passed, 4 skips that were already there, including the block on a real Postgres).

## Next

Part two of item 3 screens the named directors. A new capability takes the
officer list (persons only, role suffix stripped, at most 5 names) and is wired
into kyb-complete for the 7 countries whose registry returns directors: NO, UK,
AT, ES, DE, FR and GR. It needs a Dilisense call-cost check before pricing, and
the onboarding pipeline run, which needs the vendor key in production.
After merge, check that GET /v1/solutions/kyc-sweden lists four steps and no
PEP in its description.
