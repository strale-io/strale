Intent: make the code and the guides follow the nine permissions of 1 January 2027 (DEC-20270101-A), and close some loose ends.

What changed:

- **Price increases** (`apps/web/src/content/price-changes.ts`): a new or changed row must start at least 14 days
  after the day it is checked. Rows already on main keep their dates. A raised price without any row is still
  caught only by review.
- **Sources whose terms say nothing** (`scripts/source-notices.mjs`, used by `new-tools:check` and
  `vendor-terms:check`): a terms record may say `resale: "silent"` with `notice: "N-<number>"`, `public_source: true`
  and `about_people: false`. It counts only when that line under `## NOTICES` has stood on main, unchanged, for 72
  hours, its end time has passed, it names every host, and nothing in `## OPEN` is about the source. The line's
  format is in `docs/company/DECISION-QUEUE.md`. No source uses this yet.
- **Tools that read a page the caller names**: the check's texts and the skill now say the safe page reader is enough.
- **Bundle prices**: €0.02 to €49, and always above what the steps cost us (`solution-catalogue.integrity.test.ts`).
- **Railway**: `railway.json` is gone. Railway stopped reading it, and nothing here read it but one test, which now
  holds the app to the list in `apps/api/railway-config.md`.
- **Daily run**: may act on `## NOTICES` lines whose time has run out without an objection or open question.
- **`paid-tool-check.pglite.test.ts`**: the planted number can no longer turn up in a random id.

To put a silent source live: merge the notice line, tell Petter in chat the same day, wait 72 hours, then open the
tool's pull request. If Petter objects later, change the record's `resale` and pause its tools in the same pull
request; `vendor-terms:check` fails on every branch until the record and the line agree.
