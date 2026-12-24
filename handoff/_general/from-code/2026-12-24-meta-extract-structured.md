Intent: let meta-extract say which language versions a page declares and what its JSON-LD holds, at the same price and slug.

## What changed

- New fields: `hreflang` (every alternate in the link tags with its issues, duplicates, x-default, self-reference), `structured_data` (every JSON-LD block with its types, where and why one does not parse, and properties on Google's required lists that are absent) and `limits_reached` (what was cut on a very large page).
- The old fields keep their names and answers. Their reader is now one pass over the page (`lib/page-metadata/head-values.ts`), compared with the old expressions on 100,000 generated pages. The old ones took 8.5 seconds for one field on 128 KB of unclosed tags.
- Bundles return meta-extract as before: `lib/bundle-step-fields.ts` leaves `hreflang` and `structured_data` out of a bundle step, and keeps `limits_reached` only when a field the bundle returns was cut.
- The readers are generators; `lib/page-metadata/breaks.ts` goes back to the event loop whenever a stretch has lasted 25 ms and the reader can pause.
- `@id` is resolved against the page's base address, and an object that holds only `@id` and a type counts as a reference.
- Google's lists and the ISO code lists are in `config/reference-data.yaml`, read 2026-12-24.

## Known and left as it was

- Old fields: a value stops at an apostrophe, attributes without quotes are missed, canonical is only found when `rel` comes before `href`, and tags inside comments are read. `canonical_url` keeps `&#038;` undecoded. `structured_data` and `hreflang` read as a browser does, so a commented-out JSON-LD block is in `json_ld` and not in `structured_data`.
- Google removed its FAQ documentation, so FAQPage is reported without a list.

## After the merge

- The boot text sync publishes the manifest text; no startup block and no new variable. The known answer now checks by value that `title` and `og.title` contain "strale": a presence check on a `common` field is not enforced, so without this no check depended on the page (`archive/receipts/2026-12-24-test-run-meta-extract-replay-contract.json`).
- `strale-capabilities` holds a copy of the description and is listed in `docs/release/pending-tool-releases.yaml`.
- Confirm in production with one call on a page that has alternates and JSON-LD.
