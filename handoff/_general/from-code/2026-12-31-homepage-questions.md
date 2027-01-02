Intent: add the approved questions and answers to the home page, and show UK companies in its hero while the Swedish lookup is down.

# Home page: questions, and UK companies in the hero

- **Merge only after the 1 January price change is confirmed.** The questions repeat the free-call terms.
- The eight questions are in `apps/web/src/content/home-questions.ts`, word for word as Petter approved them on 30 December (fix 4 in `2026-12-30-strale-master-takeover-next-account.md`). `apps/web/test/home-questions.test.ts` holds the wording; the numbers come from the build.
- Two of the approved sentences are not fully true and were built as approved. Petter decides on the corrected versions; they are in the pull request:
  - Question 2 counts Sweden among the countries while its lookup is down.
  - Question 8 says the highest price is set "on every call". The API with a key requires it. Over MCP it is optional, with a default, and a wallet call has only the quoted price.
- **Put Swedish companies back** when `swedish-company-data` answers again. The comment above `PORTS` in `apps/web/src/components/SwitchboardHero.astro` says how; `apps/web/test-built/home.test.ts` checks the UK row and changes with it.
- The published example of `uk-company-data` is a small private company. The hero does not use it, but the tool's own page still shows it.
