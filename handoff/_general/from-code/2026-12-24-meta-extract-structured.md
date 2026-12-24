Intent: let meta-extract say which language versions a page declares and what its JSON-LD holds, at the same price and slug.

## What changed

- New fields: `hreflang` (every alternate in the link tags with its issues, duplicates, x-default, self-reference), `structured_data` (every JSON-LD block with its types, where and why one does not parse, and properties on Google's required lists that are absent) and `limits_reached` (what was cut on a very large page).
- The old fields keep their names and answers. Their reader is now one pass over the page (`lib/page-metadata/head-values.ts`), compared with the old expressions on 100,000 generated pages. The old ones took 8.5 seconds for one field on 128 KB of unclosed tags.
- Bundles return meta-extract as before: `lib/bundle-step-fields.ts` leaves the three new fields out of a bundle step.
- Google's lists and the ISO code lists are in `config/reference-data.yaml`, read 2026-12-24.

## Known and left as it was

- Old fields: a value stops at an apostrophe, attributes without quotes are missed, canonical is only found when `rel` comes before `href`, and tags inside comments are read. `structured_data` and `hreflang` read as a browser does, so a commented-out JSON-LD block is in `json_ld` and not in `structured_data`.
- Google removed its FAQ documentation, so FAQPage is reported without a list.

## After the merge

- The boot text sync publishes the manifest text; no startup block and no new variable.
- `strale-capabilities` holds a copy of the description and is listed in `docs/release/pending-tool-releases.yaml`.
- Confirm in production with one call on a page that has alternates and JSON-LD.
