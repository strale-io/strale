Intent: tools answer input that is not valid with every field their manifest guarantees, or refuse it unbilled when there is no verdict to give.

A missing field that the manifest guarantees raises the "guaranteed output fields missing" alert and breaks code that reads the field. Fourteen tools had it. What each one gives now:

| Tool | Input | Before | Now |
|---|---|---|---|
| `age-verify` | not a date, or a birth after the reference date | six fields absent | ages, `meets_minimum` and `days_until_minimum` null; `minimum_age_checked` and `reference_date` filled in |
| `container-track` | not a container number | `status` absent | `status` null |
| `credit-score-band` | unknown `system`, or a `score` outside the scale | billed answer with only `error` | refused, unbilled |
| `credit-score-band` | a `score` with decimals | an error between two bands (739.5), otherwise a band | refused, unbilled |
| `cz-bank-account-validate`, `cz-birth-number-validate`, `cz-ico-validate` | wrong format | parsed fields absent | null; `checksum_algorithm` always given |
| `date-parse` | text that is not a date | date fields absent | null; still `parsed: false`, billed as before. Since PR 1362 text without a date is refused, unbilled; only an impossible day still gets this answer |
| `email-reputation-score` | not an address | `domain`, `provider_type` absent | null |
| `eori-validate` | wrong format | trader fields absent; `country_code` the first two characters, letters or not | null; `country_code` null unless it starts with two letters |
| `incoterms-explain` | unknown term | billed answer with `error` and the list of codes | refused, unbilled; the refusal lists the codes |
| `phone-normalize`, `phone-validate` | text that cannot be read as a number, or a local number without its country | billed `valid: false` | refused, unbilled |
| `phone-type-detect` | text that cannot be read as a number | billed answer with every flag false | refused, unbilled |
| `phone-type-detect` | type not known | `is_mobile` and the others false | null |
| `vat-format-validate` | no country prefix | country and `format_valid` absent | country null, `format_valid` false |
| `vat-format-validate` | prefix without a number format (LI) | billed `valid: false` | refused, unbilled; points to `vat-validate`. XI is checked like the others since PR 1349 |
| `flight-status` (not on sale) | no key for the source | the airline's name sold as a flight status | fails, unbilled; fields the source leaves out are null |

Changes a buyer can notice on input that is fine:

- `phone-normalize` uses the full numbering data. `+46701234567` now has `type: MOBILE` (was null), and `+46999999999`, outside every Swedish range, is `valid: false` (was true).
- `eori-validate`, `phone-type-detect` and the others can return null where the schema used to allow only a string or boolean. The published schemas say so.

Left on purpose:

- `crontab-generate`: its fix needs `lib/cron-schedule.ts` from PR 1326.
- `charity-lookup-uk`, `uk-disqualified-director-check`: the honest fix is to promise less (`common`). That is a change of a published promise on screening data, so it is for Petter.

When this and PR 1321 are both on main: `KNOWN` in `apps/api/src/capabilities/guaranteed-fields-on-every-path.test.ts` must keep only `charity-lookup-uk`, `crontab-generate` and `uk-disqualified-director-check`. The test fails until then. `UNREAD` stays as it is. Tried on a throwaway merge.

Seen here and fixed in PR 1356 (`2026-12-24-small-wrong-answers.md`): `age-verify` accepted 30 February, `incoterms-explain` matched part of a word, `date-parse` returned impossible ISO dates as parsed, and the nine-digit check in `cz-birth-number-validate` always passed.

Evidence: `archive/receipts/2026-12-24-test-run-guaranteed-fields-before.json` (source of main: 26 of 34 fail) and `archive/receipts/2026-12-24-test-run-guaranteed-fields.json` (0 of 2144). Three planted faults, all caught. Nothing was called live.

`flight-status` no longer holds a list of airline names, so its row `flight-status-airlines` is gone from `config/reference-data.yaml`.

After review round 1:

- `libphonenumber-js` goes from 1.12.38 to 1.13.19. The old release did not know newer ranges, so with the full data real numbers such as `+46787908686` read as not valid. Its register row had a yearly review with the first one in March 2027, which would not have warned. It is now dated 2026-12-17 (the release), checked 2026-12-24, and due every 90 days.
- `phone-validate` reads the same full data as `phone-normalize`, so the two give the same `valid` and type. Compared over 98,000 made-up numbers in every country, the switch to the full data changes only `valid` (always true to false, for numbers outside a country's ranges) and `phone_type` (known instead of `unknown`). The new release also changes the country, format or E.164 form of a few numbers, in all three phone tools: Benin's old 8-digit numbers are no longer possible, and a Zimbabwean number now keeps its leading 0.
- `age-verify` with both dates unreadable now fails, unbilled, because the reference date is read first. It was a billed answer about the birth date.
- EU invoice bundles run `vat-format-validate`. For a prefix without a format that step now fails, so the run reads "partial". When every other step fails too, the run has no successful step left and is not charged; before, this step's answer made it charged.
- Before `flight-status` is ever sold: its old example, just an airline's name, may still be stored in the production database. The startup sync keeps a stored example when the manifest declares none (`withRuntimeExample`, `apps/api/src/lib/capability-field-authority.ts`). Check `output_schema.example` and replace it.
- `claude/wrong-facts-1` changes `credit-score-band` too and gives 739.5 the lower band. After a merge the refusal here comes first, so 739.5 is refused. `vat-format-validate.ts` and `manifest-consistency-allowlist.txt` conflict with that branch.
- Evidence: `archive/receipts/2026-12-24-test-run-guaranteed-fields-r2-before.json` (source and package of 6b6eed12: 12 of 55 fail) and `archive/receipts/2026-12-24-test-run-guaranteed-fields-r2.json` (0 of 630). Two planted faults, both caught.

After review round 2:

- The three phone tools read the number in one place, `readPhoneNumber` in `apps/api/src/capabilities/lib/phone-number.ts`. `0701234567` without a country is a real mobile once SE is known, so "not valid" was a guess: the call is now refused, unbilled, and says to add the country calling code or the country. When the country given is not one the library knows (`UK`, `Sweden`), the refusal names that field. A number that was read and is not valid is still a billed `valid: false`.
- Bundles `contact-verify` and `hr-candidate-screen` run `phone-validate`. For such a number that step now fails, the run reads "partial" and is charged as long as another step gives an answer, and the step's error says what to send. The advice also mentions `country_code`, which these two bundles do not take; the country calling code works in both.
- `phone-validate`'s schema now names every field of its answer, and allows null for the country of a number that has none, such as `+80012345678`.
- `age-verify` refuses an unreadable `reference_date` as an input error, so the caller is not told to retry.
- Known-answer tests, health inputs and bundle examples all use numbers with a calling code, so none relied on the old answer. The website's example for `phone-validate` shows `phone_type: "mobile"`; the tool answers `MOBILE`. Not changed here.
- The comparison of old and new answers over the review's inputs was not finished in this session.
- Evidence: `archive/receipts/2026-12-24-test-run-guaranteed-fields-r3-before.json` (source of e99d44c5: 17 of 79 fail) and `archive/receipts/2026-12-24-test-run-guaranteed-fields-r3.json` (0 of 715). Three planted faults, all caught.
