Intent: land audit item 9 (founder approval #9, 2026-12-20): token-project-dd defined once, at the price production charges.

- The solution catalogue declared token-project-dd twice: €2.00 with five steps and €0.75 with seven. A re-seed would have repriced it silently.
- Production serves it at 62 cents over seven steps (checked 2026-12-21 on GET /v1/solutions/token-project-dd). The €2.00 entry is removed and the survivor set to 62, so a re-seed changes nothing in production.
- seed-solutions.test.ts refuses any duplicate slug and pins this bundle to 62 cents and seven steps (24 tests pass).
- promise-audit tracks.yaml notes the bundle is defined once.

Next: wip/signed-verify (a3fc6e6f) with its MED/LOW follow-ups, then item 3 (PEP on directors).
