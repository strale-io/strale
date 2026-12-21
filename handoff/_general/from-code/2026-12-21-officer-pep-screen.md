Intent: audit item 3, part two, PR A — add the officer-pep-screen capability (PEP screening of up to 5 company officers taken from a registry's officer list).

## What landed
- Executor `apps/api/src/capabilities/officer-pep-screen.ts`. Accepts `officers` (or `legal_representatives` / `directors`), strings or objects. Normalises "Name (Role)" and "SURNAME, Given", skips organisations, empty names and duplicates, and puts directors and board roles first. It screens at most 5 people with Dilisense checkIndividual (with dob when known). One vendor failure fails the whole call, so a partial "no PEP" never ships.
- Manifest `manifests/officer-pep-screen.yaml` (€0.25, compliance, screening_signal, paid_prepaid).
- Dilisense registries list the new slug beside pep-check: credential-health, upstream-health-gate, event-triggers, interrupt-sender, dependency-manifest and sweep-denylist.
- Tests: archive/receipts/2026-12-21-test-run-officer-pep-screen.json (first pass) and archive/receipts/2026-12-21-test-run-officer-pep-screen-review-fixes.json (after review: body limit, parallel calls under the sync window, all_people_screened, organisation detection, role priority in more languages, read limit counted, alias fallthrough, namesakes with different birth dates).

## Next (in order)
1. After merge and deploy, run the GitHub Actions workflow "Onboard capability": slug officer-pep-screen, mode onboard, discover on. Then run validate-capability, readiness and smoke per DEC-20260320-B.
2. PR B: wire the step into kyb-complete-{no,uk,at,es,de,fr,gr} after pep-check (input `officers: $steps[0].<legal_representatives|directors>`). Use startup block 0162 with run policy every_boot, or once only after it has confirmed the capability row exists. Insert the step, shift later step_order, narrow the copy of all 19 kyb-complete bundles ("PEP screening of up to 5 company officers and of any contact person you name" / "PEP screening of a contact person you name"), and add 25 to component_sum_cents in the seven officer countries. The generator diff is saved as a scratch patch; redo it from this note if the scratch is gone.
3. Later: pep-check and officer-pep-screen duplicate the Dilisense call code; extract a shared helper.
