Intent: add the approved questions and answers to the home page, and show UK companies in its hero while the Swedish lookup is down.

# Home page: questions, and UK companies in the hero

- The eight questions are in `apps/web/src/content/home-questions.ts`, in the wording Petter approved on 30 December 2026. On 2 January 2027 he approved the page with two corrected answers (DEC-20270102-I): the number of countries leaves Sweden out while its lookup is down, and the last answer says what holds with an API key and with a wallet. `apps/web/test/home-questions.test.ts` holds the wording; the numbers come from the build.
- **The number of countries goes back by itself.** It counts the company lookups in the live catalogue, and the daily quality job took `swedish-company-data` off that list. It says 23 until the tool is listed again, or another country's lookup comes back first.
- **Put Swedish companies back** when `swedish-company-data` answers again. The comment above `PORTS` in `apps/web/src/components/SwitchboardHero.astro` says how; `apps/web/test-built/home.test.ts` checks the UK row and changes with it.
- The published example of `uk-company-data` is an invented company (`2026-12-31-written-examples.md`). The hero does not use it: it shows a recorded answer for Tesco PLC.
