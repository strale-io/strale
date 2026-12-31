# Hong Kong company register: the founder's approval, 2026-12-24

The Strale master session asked Petter: "Do you accept the Hong Kong government's uncapped
liability clause for Moonlighter, so I can test the speed and build the lookup if it holds
up?" Petter replied in session on 2026-12-24, about 02:33 Stockholm time: **"yes"**.

The clause is in the terms of DATA.GOV.HK, version 1.2, last updated on 26 May 2025
(https://data.gov.hk/en/terms-and-conditions, read 2026-12-24): "you shall indemnify the
Government and the Relevant Organisations against any allegations or claims of infringement
of the rights of any person and all costs, losses, damages and liabilities incurred by the
Government and the Relevant Organisations, which in any case arise directly or indirectly in
relation to your use, reproduction and/or distribution of the Data". It names no upper limit.

What the approval covers:

- **Hong Kong only.** It is no precedent for a similar clause elsewhere.
- **Speed first.** The lookup is built only if the source holds up. Five rounds over 17 hours
  from production took 0.9 to 5 seconds in four rounds, and 38 to 40 seconds or no answer
  within 55 seconds in one. A call therefore ends after 25 seconds, uncharged.
- **Price:** EUR 0.05 per call.
- **Credit** to the Government, the Companies Registry and DATA.GOV.HK with every answer, and
  the facts passed on unchanged, with their source and date.

What it did not cover: merging the pull request, the personal-data label, and the run that puts
the tool on sale. Petter approved those on 2026-12-30, about 18:47 Stockholm time, with
**"Launch the five tools"**; the Hong Kong lookup was one of the five, at EUR 0.05 and with the
personal-data label. The label is: personal data yes, category address, because the registered
office of a small company can be somebody's home. The approval is recorded in
`handoff/_general/from-code/2026-12-30-strale-master-takeover-next-account.md`.

Where it lands: `manifests/hong-kong-company-data.yaml`, its executor, the terms record in
`apps/api/src/lib/vendor-terms.data.json`, and `config/vendors.yaml`.
