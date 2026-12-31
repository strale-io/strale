Intent: a web page with one very long character number must not end a customer's call.

parse5 throws "Invalid code point NaN" on a character reference of about 256 hexadecimal or 309 decimal digits, zeros in front included. Every reader of web pages here goes through parse5, so one such reference in a page ended the call with an error. Nobody was charged for it.

- `capabilities/lib/character-reference.ts` writes these numbers short, with the same meaning. It is called where HTML goes into parse5: `lib/html-tags.ts`, `lib/page-links.ts`, `lib/html-parse-bound.ts` and `lib/company-enrich/structured-metadata.ts`.
- Reached from: accessibility-audit, broken-link-check, company-enrich, company-tech-stack, domain-contact-extract, link-extract, og-image-check, seo-audit and url-to-markdown.
- `long-character-references.test.ts` runs each of the four readers on such a page. All four fail without the change.
- The same file is in the search-and-read pull request, with the same content, so the two merge in any order.

Follow-up, after the review of #1479:

- `lib/html-parse-bound.ts` shortens after the bound, because a tag that the bound drops can join `&#x` to the digits behind it.
- `lib/company-enrich/structured-metadata.ts` shortens only meta tags, the title and icons. JSON-LD is plain text and stays as written.
- `character-reference.ts` says how much it may be given: one run of about 6 MiB of digits overflows its pattern. Every caller passes 2 MiB or less (`CONVERSION_LIMITS.maxInputChars` for Markdown).
- #1334 holds the first version of `character-reference.ts`. Merge #1334 first, or take this version when the two meet.
