Intent: record Petter's 2026-12-23 yes to up to 12 Serper searches per paid keyword-rank-batch call.

- Recorded on DQ-39 and in the Serper row's findings in `apps/api/src/lib/vendor-terms.data.json`. The settled `permission` block and the archived reply are unchanged: `vendor-terms:check` freezes them.
- Next: Petter's dispatch of the "Onboard capability" workflow for `keyword-rank-batch` (mode onboard, discover off, fix off). The next boot after it lists the tool at 20 cents (block 0177, part 2).
- If that run is not green, do not deploy or restart until the tool's row is fixed: the listing step records its result once, and a boot on a half-made row would mean it never lists.
- The run's summary says the known answer was not verified even when green, because paid tools are never called from tests. The first live call is the first real check.
- Then check: `GET /v1/capabilities/keyword-rank-batch` answers 200 with price 20, and the tool is in `/x402/catalog`.
- Also here: Petter sent the Fishmesh reply (OUTBOX row moved to `awaiting_reply`), and a new line in `docs/company/VOICE.md` on emails drafted in Petter's name: no remarks about email versus calls.
