Intent: make the checks and the guides follow DEC-20270102-N ("Act, then tell") for sources whose terms say nothing.

What changed:

- A terms record with `resale: "silent"` now needs `told_petter_on: "YYYY-MM-DD"` (UTC, not a day to come) where it
  needed a notice number. The tool may go live in the same pull request. The notice line for sources and the reading
  of its 72 hours on main are gone from `scripts/source-notices.mjs`. No record used them.
- Still refused: terms that forbid resale; data about people outside an official register; a source that main has with
  another verdict, without Petter's decision; an entry under `## OPEN` about the source; another record that forbids
  the same host; a tool whose manifest does not fit.
- `## NOTICES` in the decision queue is now only for corrections on privacy, security, method and compliance pages
  (number 5), which keep their 72 hours.

This replaces the part about silent sources in `2027-01-01-permissions-in-code.md`.

To put a silent source live: record the terms, tell Petter in chat, write that day in the record and open the pull
request. If Petter objects, pause the tools on the record and change its `resale` in the same pull request.
