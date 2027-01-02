Intent: pages state limits and facts the code already holds, and promise no more than the tools do.

- Invoice checks say the bank check tests the IBAN's format, not who owns the account. The bundle descriptions from the API still say "validates payment details": they are database rows, so changing them needs a migration.
- The skill-gap limitation reaches the database by itself at the next start (manifest text sync).
- The added `uk-cop-check` limitation does not: a compliance tool's text is report-only at start. Run the limitations sync for it before the tool is listed.
- `uk-cop-check`'s input table still lists `test_outcome`; whether a live key may send it is still open.
