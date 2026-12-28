Intent: the risk summary written without the model must not rate a company with findings as clean.

- `risk-narrative-generate`, fixed rules only (no model answer, a rejected model answer, or a dead-company record). The model's own summaries are unchanged.
- Adverse media rated low, medium or high, a PEP match, and any check reporting medium risk or more are now findings: not listed as passed, counted in the summary, and the overall level is at least that of the most serious one.
- `officer-pep-screen` always returns a `skipped` list; it was read as "the step was skipped", so every completed screen said "could not be completed".
- A screen of only some of the officers is a low finding, not a pass.
- A step the bundle withheld (`unavailable: true`) was listed as passed, a sanctions check included. It now reads "could not be completed", like a skipped one.
- Draft #1324 rewrites the same function and gives the same levels for the findings above. Two differences: it rates a withheld sanctions, PEP or adverse media check medium, where this version gives low, and a withheld French insolvency check low, where this version gives medium. Keep the medium. Its summary wording differs and it raises no flag for a skipped step, so 6 of the first 13 tests in `risk-narrative-generate.findings.test.ts` fail there as written. Whoever rebases it can drop this version and adapt those.
- Not changed: a failed or skipped check still counts towards the level by number, and a withheld one now counts with them, so a bundle bought with few inputs can read "critical" (four or more skipped steps). #1324 changes that.
- Not changed: a failed validation (`valid: false`) is a high flag, but one alone leaves the overall level at low (pinned in `risk-narrative-generate.sanctions.test.ts`).
