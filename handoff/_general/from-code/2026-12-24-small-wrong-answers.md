Intent: five tools stop giving answers that look right and are not, and three company lookups stop listing a field they never return.

| Tool | Was | Is |
|---|---|---|
| `age-verify` | 30 February was moved to 2 March and accepted, as date of birth and as `reference_date`; "1990" and "1990-02" were read as the first day | `date_of_birth_valid: false`; a bad `reference_date` is refused, unbilled |
| `age-verify` | a number for either date, or text for `minimum_age`, crashed or gave a wrong `days_until_minimum` | dates refused, unbilled, with what to send; `"18"` is read as 18, anything else that is not a whole number is refused |
| `date-parse` | `2025-02-30`, `31/04/2025`, `30 February 2025`, `2025-W60` came back as parsed | `parsed: false`, null fields, and an error naming the date as read |
| `incoterms-explain` | any part of a name matched ("free" gave FCA, "to" gave CPT); the full name "Delivered at Place Unloaded" gave DAP | needs the code, a full name, or at least the first two words of one name; anything else is refused, unbilled |
| `charity-lookup-uk` | `registered` unless the source said `active: false` | `registered` or `removed` when the source says so, else `unknown` |
| `cz-birth-number-validate` | nine digits: `checksum_ok: true` | `checksum_ok: null`, and the reason says the number could not be checked; nine digits with a year from 54 to 99 are not valid |
| `resolveCountryAlpha2` | two words that are not countries gave something other than a code | null |

- `is_valid` stays true for a nine-digit number with a real date. It says only that format and date are valid; the reason and the limitation say so.
- **`vat_number`** is gone from the schemas of `au-`, `lithuanian-` and `us-company-data`. No bundle reads it from them, on `main` or with the seven bundles of PR 1331. Two Swiss bundles do read it from `swiss-company-data`; PR 1331 handles that one, so it is not touched here. No bundle reads it from `singapore-company-data` either, but PRs 1319 and 1335 change the lines beside it: drop it there, or once one of them is in.
- **Website:** the `phone-validate` example shows `phone_type: "MOBILE"`. That is what the tool answers once PR 1342 is in. On `main` it answers `unknown` for this Swedish number.
- **PR 1342** changes the same tools. The parts both need (the refusal in `incoterms-explain`, its manifest and output contract, and the type of `checksum_ok`) are the same text in both, so the two merge in either order. In `age-verify` the check on the date of birth stands above the block that PR 1342 rewrites; that block's own "not a date" answer can no longer be reached and can go once both are in.

Not changed, found on the way: `date-parse` falls back to the JavaScript date reader, which finds a date in "hello 5" and "invoice 12", reads "12/25" as 2001, and reads "01/02/03" as month first without marking it ambiguous.

Evidence: `archive/receipts/2026-12-24-test-run-small-wrong-answers-before.json` (the new tests on main's code) and `archive/receipts/2026-12-24-test-run-small-wrong-answers.json`. Old and new were also compared over 21,627 inputs, and 17 planted faults were all caught. Nothing was called live.
