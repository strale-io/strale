Intent: build `search-and-read` (€0.15): one Google search, returned with the clean text of the top pages that may be read, up to 5. Not on sale: it needs review, a merge, an onboarding run and the founder's approval to launch.

## What is here

- `apps/api/src/capabilities/search-and-read.ts`: the search through the metered Serper helper, the page reads, the answer.
- `apps/api/src/capabilities/lib/search-page-rules.ts`: results that are not opened, judged by address.
- `apps/api/src/capabilities/lib/page-text.ts`: a page's text, and what the page says about itself.
- Manifest, Serper provider list, a new finding on Serper's terms record, release list row. The category `web-scraping` puts it under the website's web tools.
- No startup migration, no new configuration, no scheduled job. It uses the Serper key the API already has. A merged new tool starts as `validating`, so it is not visible or on sale.

## What is not read

Every result stays in the list with `read: false` and a reason.

- **News and magazines**, because the data-access rule forbids selling media as content. Three checks: a list of publishers, names and folders in the address (`…times`, `…gazette`, `/news/`), and the page's own marks (`NewsArticle` and its kin in JSON-LD or microdata, `NewsMediaOrganization`, news keywords, or an Open Graph article with both a time and a section). They have no excerpt either.
  - It can miss a small publisher with an ordinary address and no marks.
  - It leaves out too much on purpose: company press pages under `/news/`, blogs that mark posts as news, all of Substack and Medium.
- **People:** social networks, people search, contact databases, and pages marked as a profile. No excerpt. An ordinary page about a person is read.
- **Blocklisted sites and company databases.**
- **Refusals:** robots.txt, 401, 403, 407, 429, anti-bot pages, logins, paywalls. A host that refused is not asked again in the call.
- **Pages that ask not to be copied:** `noai`, `nosnippet`, `noarchive` or `none` in a robots tag or header, or a text-mining reservation. This goes further than the rule requires.
- PDFs and other files, pages over 2 MiB (their marks could come after a cut), pages with under 100 characters of text.

## Text extraction

It keeps `url-to-text`'s idea of text, read in one pass, so the time grows in step with the page's size. It does not use the Markdown converter: #1318 shows that its worker can crash the process, and search results should not be able to load it. Invisible characters that can carry hidden instructions are removed. `page-text.ts` here and `page-links.ts` in the broken-link-check pull request each have a tag reader; once both are merged they can share one.

## Charging

Uncharged when Google has no results, when the search fails, and when no page could be read: a list of titles is what `google-search` sells. Charged when at least one page was read, also when fewer were read than asked for; `pages_read` and the summary say so.

## Limits

One search and at most 10 page requests per call (plus robots.txt), 7 seconds for the search, 6 per page, 12.5 in all, 10,000 characters per page.

## Not run live

The Google search: there is no Serper key in the build session. Its reply is mocked in the shape `google-search` already parses. Page reads were run live on 2026-12-24 on neutral pages with a hand-written result list.

Receipt: `archive/receipts/2026-12-24-test-run-search-and-read.json`.

## Open

- **Founder, before launch:**
  - The data-access lane. The rule has a lane for a page the customer names and one for a source whose terms Strale checked. A page picked by the customer's search is neither, and page text that is not news can still be an article, such as a blog post.
  - Personal data. Proposed `processes_personal_data: true`, because page text can name people and hold contact details. A caller can also search for a person's name.
  - Launch and price.
- After launch, the recording can move to `__fixtures__/upstream/` with `scripts/record-upstream.ts`.
- Possible follow-up: `url-to-text` could use this text reader.
