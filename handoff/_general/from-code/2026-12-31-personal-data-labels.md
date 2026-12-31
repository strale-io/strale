Intent: label company-news, lei-lookup, npm-package-info and pypi-package-info as handling personal data. Petter approved it on 2026-12-31; the exact words are in `docs/strategy/2026-12-31-personal-data-labels-approval.md`.

Branch `claude/personal-data-labels`. The coordinating session reviews and merges.

## What changed

- The four manifests say yes and name the kinds of data.
- New startup-migration block 0210 (ledger M150, once only) writes the same label on the four rows. The manifest text sync at boot does not carry these two columns.
- `GET /v1/audit/:id` for a tool call now shows the personal-data label the call stored when it ran. It used to read the tool's label of today, so labelling a tool would have changed what earlier records said. Rows without a stored label, those emptied after 90 days included, still read the tool's label.
- Two reviewed sample requests: pypi-package-info keeps the one it had, company-news gets one.

## Effects to know about

- Bundle runs store no label, so their records are still worked out from the bundle's tools of today. Every bundle on sale with one of the four has lei-lookup and already said yes. A record of kyb-essentials-es can now also list "address".
- A signed receipt for one of the four points to a new version of the tool's declaration, because the label is part of it.
- lei-lookup and npm-package-info publish no sample request, as before: their manifest test input is the word "test", which is never published.

## After deploy

- `SELECT slug, processes_personal_data, personal_data_categories FROM capabilities WHERE slug IN ('company-news','lei-lookup','npm-package-info','pypi-package-info')` shows true and the kinds on all four (needs a database read).
- The 402 answer for pypi-package-info still carries `{"package":"requests"}`.
