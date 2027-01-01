Intent: put the approved text about mail on the Privacy page, so that the daily mail check can start (DEC-20270101-H).

- **Page:** `apps/web/src/pages/privacy.astro`, sections 2, 3, 4 and 6. Sections 4 and 9 also have the new, shorter promises of
  notice (DEC-20270102-A). Section 11 of the Terms keeps its 30 days' email.
- **Code made to match the text:** the page promises 90 days for the fingerprint of a mail. Two cases kept it longer: a mail
  that was deleted before a summary listed it, and a mail check that is switched off. Both are now removed after 90 days
  (`store.ts`, `run.ts` in `apps/api/src/lib/mail-check/`).
- **Decisions recorded:** DEC-20270101-F (website monitoring plans), G (speech to text), H (the text about mail),
  DEC-20270102-A (the notice text).

Left: Petter's answer on the sentences on the same page that the pull request lists as out of date; then his sign-in, the
by-hand checks in `docs/operations/daily-mail-check.md` and the switch.
