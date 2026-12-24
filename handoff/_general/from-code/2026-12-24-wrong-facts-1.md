Intent: small lookup and format tools answer from checked sources, name every candidate when several fit, and say so when a value is not known.

| Tool | Corrected |
|---|---|
| `shipping-track` | Carrier formats rebuilt from the UPU S10 standard (check digit and country code at the end) and the carriers' own number descriptions. All carriers that fit are returned; "high" only when a check digit or an unambiguous prefix confirms it. The description says that the tool does not track the parcel. A number that fits nobody is refused, unbilled. |
| `timezone-lookup` | Zones for every ISO country and Kosovo from the runtime's IANA data. A country with several times returns all its zones in `timezones`, and the single fields are null. Quarter-hour offsets, offsets above 12 hours and southern daylight saving time are read correctly. A place it does not know is refused, unbilled. |
| `company-id-detect` | UK prefixes, Belgian numbers starting with 1, LEI check digits. `best_match` is null when two countries fit equally well (`ambiguous: true`). No fit is refused, unbilled. |
| `swift-validate` | Accepts BICs from every ISO country and Kosovo (`lib/iso-3166.ts`); the typed list is gone. |
| `swift-message-parse` | Block 1 is the sender in an input message and the receiver in an output message. Without block 2 neither is named; the address is in `block1_bic`. The terminal letter is no longer part of the BIC. Text with no block or field is refused, unbilled. |
| `tax-id-validate` | Brazilian CNPJ with letters, Singapore UEN forms, XI numbers, `EL` as a country code, numbers with dots. A country without a format is refused, unbilled, instead of called invalid. |
| `sec-filing-events` | Form 8-K items 1.05 and 6.01 to 6.06. |
| `credit-score-band` | Experian UK is 0-1250 and Equifax UK 0-1000, with the publishers' bands. FICO percentiles follow published shares; the other systems have none published, so the field is null. |
| `vat-format-validate` | XI is a known prefix. An all-digit Spanish number and the letters O and I in a French key are rejected. The text no longer says that check digits are checked. |

Sources are named next to each table and in `config/reference-data.yaml`. Not checked again on this date: the rows of `company-id-detect` other than GB, BE and LEI, the rows of `tax-id-formats.ts` other than BR and SG, the CH, NO and GB rows of `vat-format-validate`, and the tag names of `swift-message-parse`.

Overlap with PR 1342 (`credit-score-band`, `vat-format-validate`): both follow its rules (refuse unbilled what has no verdict, null for promised fields). What the second one to land must change is in the pull request text.

After the merge: the manifest texts reach the database at boot, but test inputs and expected values do not. Run the `onboard-capability` workflow (backfill, then discover or fix) for `shipping-track`, `timezone-lookup`, `company-id-detect` and `swift-message-parse`, or their scheduled tests keep the old expectations.

## container-track (off sale): rows to correct before it returns

Checked against the register pages at bic-code.org. Not changed here.

| Prefix | Now | Register |
|---|---|---|
| TCLU | Turkon | Triton |
| TEMU | Triton | Textainer |
| GESU, GATU | Gold | Textainer |
| SEGU | Hamburg Süd | Textainer |
| CRSU | Cronos | Textainer |
| TCKU | TransAmerica | Triton |
| PONU | Hapag-Lloyd | Maersk |
| UACU | United Arab Shipping | Hapag-Lloyd |
| KMTU | HMM | Korea Marine Transport (KMTC) |
| SMCU | Samudera | SM Line |
| ECMU | Evergreen | CMA CGM |
| DRYU, INBU | Dong Fang, Interpool | SeaCube |
| WFHU | Wan Hai | Waterfront Container Leasing |

A prefix names the owner of the box, often a leasing company, not the carrier moving it. The tool should say that too.
