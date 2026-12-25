Intent: build `search-and-read` (€0.15): one Google search, returned with the clean text of the top pages that may be read, up to 5. Not on sale: it needs review, a merge, an onboarding run and the founder's approval to launch.

## What is here

- `apps/api/src/capabilities/search-and-read.ts`: the search through the metered Serper helper, the page reads, the answer.
- `apps/api/src/capabilities/lib/search-page-rules.ts`: results that are not opened, judged by address.
- `apps/api/src/capabilities/lib/page-text.ts`: a page's text, and what the page says about itself.
- `apps/api/src/capabilities/lib/block-page.ts`: short pages sent with HTTP 200 that are a CAPTCHA, a refusal, "page not found" or a request for JavaScript.
- `apps/api/src/capabilities/lib/page-charset.ts` (the page's character set) and `link-host.ts` (used here to refuse a redirect to a host name longer than any that exists). The same two files, byte for byte, are in the broken-link-check pull request (#1329).
- Manifest, Serper provider list, a new finding on Serper's terms record, release list row. The category `web-scraping` puts it under the website's web tools.
- No startup migration, no new configuration, no scheduled job. It uses the Serper key the API already has. A merged new tool starts as `validating`, so it is not visible or on sale.

## What is not read

Every result stays in the list with `read: false` and a reason.

- **News and magazines**, because the data-access rule forbids selling media as content. Three checks: a list of publishers, names and folders in the address (`…times`, `…gazette`, `/news/`), and the page's own marks (`NewsArticle` and its kin in JSON-LD microdata or RDFa, `NewsMediaOrganization`, news keywords, or an Open Graph article with both a time and a section). They have no excerpt either.
  - It can miss a small publisher with an ordinary address and no marks.
  - It leaves out too much on purpose: company press pages under `/news/`, blogs that mark posts as news, all of Substack and Medium.
- **People:** social networks, people search, contact databases, and pages marked as a profile. No excerpt. An ordinary page about a person is read.
- **Blocklisted sites (LinkedIn, Facebook, X, Instagram, Reddit and others), known company databases, and copies of pages** in web archives, caches, translators and paywall removers. No excerpt.
  - The database and archive lists are in `search-page-rules.ts` and hold for this tool only. `lib/tos-blocklist.ts` stops every tool, and an addition there needs a decision of its own.
  - `name.*` in those lists matches the name under every country's domain. Short names and ordinary words are listed by exact domain, because other companies use them elsewhere (elle, wired, bild, dnb, newyorker, kompass). No list is complete.
- **Refusals:** robots.txt, 401, 403, 407, 429, anti-bot pages, logins, paywalls. A site that refused, or did not answer in time, is not asked again in the call. The refusal is kept for the site that gave it, also after a redirect. Refusals sent as an ordinary page are recognised by common English wordings, on short pages only.
- **Pages that ask not to be copied:** `noai`, `nosnippet`, `noarchive` or `none` in a robots or googlebot tag or a header, or a text-mining reservation. This goes further than the rule requires.
- PDFs and other files (a `%PDF-` mark in the first 1,024 bytes, a zero character, or more than 2% characters that text does not hold), pages over 2 MiB (their marks could come after a cut), pages with under 100 characters of text.

## Text extraction

It keeps `url-to-text`'s idea of text, read in one pass, so the time grows in step with the page's size. A page over 100,000 characters is not read on once a mark has ruled it out, and only character references go through the parser. Measured on 2 MiB pages: ordinary text 0.7 to 1.0 s before and 0.15 to 0.3 s after, the slowest made-up page 2.3 s before and about 0.6 s after. It does not use the Markdown converter: #1318 shows that its worker can crash the process, and search results should not be able to load it. Invisible characters that can carry hidden instructions are removed. `page-text.ts` here and `page-links.ts` in the broken-link-check pull request each have a tag reader; once both are merged they can share one.

## Charging

Uncharged when Google has no results, when the search fails, and when no page could be read: a list of titles is what `google-search` sells. Charged when at least one page was read, also when fewer were read than asked for; `pages_read` and the summary say so.

When every result was `page_unavailable`, `robots_unavailable` or `time_limit`, the failure is an upstream error and not the caller's refusal. It is not retried by the payment path and counts against the tool's own health.

## Limits

One search and at most 10 results opened per call, 3 pages per site and one at a time, up to 3 redirects each (plus robots.txt). A site is a registrable domain with all its subdomains; a hosting service's customers (`someone.github.io`) are sites of their own. 2 MiB per page and 6 MiB per call; a page that would pass the 6 MiB has been downloaded, but is not read. 7 seconds for the search, 6 per page, 12.5 in all or the caller's own shorter limit, 10,000 characters per page.

A search that fails is tried once more inside the tool, within the same 7 seconds. The payment path does not run the tool again for it, which could take a call past the 15-second limit.

Redirects are followed by the tool itself, one request at a time, so each address is judged before it is requested. A redirect that is malformed or carries login details makes that result `page_unavailable`; login details never reach the answer, an error or a log.

## Not run live

The Google search: there is no Serper key in the build session. Its reply is mocked in the shape `google-search` already parses. Page reads were run live on 2026-12-24 on neutral pages with a hand-written result list.

Receipts: `archive/receipts/2026-12-24-test-run-search-and-read.json`, and `archive/receipts/2026-12-24-test-run-search-and-read-review-fixes.json` (724 tests, 11 files) after the review of 68d6fd1a, and `archive/receipts/2026-12-24-test-run-search-and-read-review-2.json` after the review of 0bee1f27.

## Open

- **Founder, before launch:**
  - The data-access lane. The rule has a lane for a page the customer names and one for a source whose terms Strale checked. A page picked by the customer's search is neither, so the manifest has the checks as `pending`; and page text that is not news can still be an article, such as a blog post.
  - Personal data. Proposed `processes_personal_data: true`, because page text can name people and hold contact details. A caller can also search for a person's name.
  - Launch and price.
- After launch, the recording can move to `__fixtures__/upstream/` with `scripts/record-upstream.ts`.
- A sign-in page that asks only for an email address is still read as text.
- Possible follow-ups: `url-to-text` could use this text reader and `block-page.ts`. Once #1329 is merged, `redirectTarget` can use its `redirectLocation`.
