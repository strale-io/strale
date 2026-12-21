Intent: audit item 3, part two, PR B — add officer-pep-screen to the seven KYB Complete bundles whose registry lists officers, and correct every KYB Complete description so it no longer implies the company itself is PEP-screened.

## What lands
- Startup block 0162 (`apps/api/src/startup-migrations/blocks/0162-kyb-officer-pep-screen.ts`, run policy every_boot). For kyb-complete-{no,uk,at,es} (input `$steps[0].legal_representatives`) and kyb-complete-{de,fr,gr} (`$steps[0].directors`) it inserts officer-pep-screen at step 8 in parallel group 3 (with the domain checks, not with sanctions/PEP/adverse media, so one bundle never has about nine Dilisense calls in flight), moves the later steps down one, rewrites the copy to "PEP screening of up to 5 company officers and of any contact person you name", sets "Performs N automated checks" from the real step count and adds 25 cents to component_sum_cents. Prices are unchanged.
- The other twelve kyb-complete bundles get the narrower "PEP screening of a contact person you name". So does an officer bundle whose layout no longer matches the expected one (it gets no step).
- Until officer-pep-screen has a capabilities row the officer bundles are deferred and the block returns normally; every write is guarded on the old copy, so a step removed on purpose is not re-added, and an interrupted run (steps parked at 100+) is finished by the next boot.
- Solution executor: an input that is an empty list now counts as absent, so a registry that lists no officers skips the step instead of failing the bundle into "partial".
- risk-narrative-generate (algorithmic fallback): reads officer-pep-screen's `any_pep` and flags "A company officer matched a PEP list" (medium), and adds a low flag when `all_people_screened` is false.
- Generator `apps/api/scripts/seed-kyb-solutions.ts` produces the same layout and copy for a fresh database.

## Known limit
A skipped officer step (registry lists nobody) is counted as a failed check by the algorithmic fallback narrative, as every skipped step already is (domain checks without a domain, for example).

## Evidence
- Receipts: archive/receipts/2026-12-21-test-run-kyb-officer-pep-wiring.json (block 0162 against Postgres 17, executor skip, fallback narrative, startup-migrations pins).
- Fail-before: the executor skip test and two of the four narrative tests fail without their fixes.

## Next
1. After deploy: `GET /v1/solutions/kyb-complete-no` shows officer-pep-screen at step 8, the new copy, component sum 195; `kyb-complete-us` shows the contact-only copy. Officer steps appear only after onboarding (run 50727463280) created the capability row and the next boot ran block 0162.
2. Watch Dilisense 429s for a week after launch.
3. Later: pep-check and officer-pep-screen duplicate the Dilisense call code; extract a shared helper.
