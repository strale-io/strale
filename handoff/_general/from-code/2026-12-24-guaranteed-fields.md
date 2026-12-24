Intent: tools answer input that is not valid with every field their manifest guarantees, or refuse it unbilled when there is no verdict to give.

A missing field that the manifest guarantees raises the "guaranteed output fields missing" alert and breaks code that reads the field. Fourteen tools had it. What each one gives now:

| Tool | Input | Before | Now |
|---|---|---|---|
| `age-verify` | not a date, or a birth after the reference date | six fields absent | ages, `meets_minimum` and `days_until_minimum` null; `minimum_age_checked` and `reference_date` filled in |
| `container-track` | not a container number | `status` absent | `status` null |
| `credit-score-band` | unknown `system`, or a `score` outside the scale | billed answer with only `error` | refused, unbilled |
| `cz-bank-account-validate`, `cz-birth-number-validate`, `cz-ico-validate` | wrong format | parsed fields absent | null; `checksum_algorithm` always given |
| `date-parse` | text that is not a date | date fields absent | null; still `parsed: false`, billed as before |
| `email-reputation-score` | not an address | `domain`, `provider_type` absent | null |
| `eori-validate` | wrong format | trader fields absent; `country_code` the first two characters, letters or not | null; `country_code` null unless it starts with two letters |
| `incoterms-explain` | unknown term | billed answer with `error` and the list of codes | refused, unbilled; the refusal lists the codes |
| `phone-normalize` | not a number | all but `valid` absent | null |
| `phone-type-detect` | type not known | `is_mobile` and the others false | null |
| `vat-format-validate` | no country prefix | country and `format_valid` absent | country null, `format_valid` false |
| `vat-format-validate` | prefix without a number format (XI, LI) | billed `valid: false` | refused, unbilled; points to `vat-validate` for XI and LI |
| `flight-status` (not on sale) | no key for the source | the airline's name sold as a flight status | fails, unbilled; fields the source leaves out are null |

Two changes a buyer can notice on input that is fine:

- `phone-normalize` uses the full numbering data. `+46701234567` now has `type: MOBILE` (was null), and `+46999999999`, outside every Swedish range, is `valid: false` (was true).
- `eori-validate`, `phone-type-detect` and the others can return null where the schema used to allow only a string or boolean. The published schemas say so.

Left on purpose:

- `crontab-generate`: its fix needs `lib/cron-schedule.ts` from PR 1326.
- `charity-lookup-uk`, `uk-disqualified-director-check`: the honest fix is to promise less (`common`). That is a change of a published promise on screening data, so it is for Petter.

When this and PR 1321 are both on main: `KNOWN` in `apps/api/src/capabilities/guaranteed-fields-on-every-path.test.ts` must keep only `charity-lookup-uk`, `crontab-generate` and `uk-disqualified-director-check`. The test fails until then. `UNREAD` stays as it is. Tried on a throwaway merge.

Seen and not fixed: `age-verify` accepts 30 February; `credit-score-band` crashes on a fractional score between two bands; `incoterms-explain` matches part of a word and can pick a wrong term; `date-parse` returns impossible ISO dates as parsed; the nine-digit check in `cz-birth-number-validate` always passes.

Evidence: `archive/receipts/2026-12-24-test-run-guaranteed-fields-before.json` (source of main: 26 of 34 fail) and `archive/receipts/2026-12-24-test-run-guaranteed-fields.json` (0 of 2144). Three planted faults, all caught. Nothing was called live.

`flight-status` no longer holds a list of airline names, so its row `flight-status-airlines` is gone from `config/reference-data.yaml`.
