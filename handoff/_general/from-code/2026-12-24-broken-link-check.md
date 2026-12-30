Intent: build `broken-link-check` (€0.05), which reads one page the caller names, requests the addresses it links to and returns the broken ones. The founder approved its launch on 2026-12-30. Not on sale until it is merged and an onboarding run has passed.

## What is here

- `apps/api/src/capabilities/broken-link-check.ts`: reads the page, collects its links, gives each one a verdict, writes the answer.
- `apps/api/src/capabilities/lib/page-links.ts`: reads `<a href>` and `<area href>` out of HTML in one pass. `link-extract` uses a regular expression that misses unquoted and entity-coded addresses and is left as it is. A full parse5 parse was not used because a page can make its attribute check take minutes. The test compares the two on about 3,000 random pages.
- `apps/api/src/capabilities/lib/link-probe.ts`: the rules and limits for one link.
- `apps/api/src/capabilities/lib/link-host.ts`: finds the host in an address without parsing it, and limits the work on international names.
- Manifest, free-upstream label, release list row. The category `monitoring` puts it under the website's site tools.
- No startup migration, no env var, no vendor, no scheduled job. A merged new tool starts as `validating`, so it is not visible or on sale.

## When a link is called broken

A wrong "broken" is the worst answer this tool can give. It says broken only for HTTP 404 or 410, a host name that does not exist, a redirect loop, and an address no browser can open.

- HEAD comes first and only a 2xx answer to it is believed. Anything else is asked again with GET, whose body is thrown away. A refusal is not asked again.
- 401, 403, 407, 429, a robots.txt refusal, an unreadable robots.txt, a blocklisted host, an anti-bot page, a server error, no answer: "not checked", with the reason. HTTP 5xx is here on purpose, because it is often temporary.
- A network fault or a 5xx is tried once more. A missing host name must be confirmed by a second lookup.
- A redirect loop on a site that sets cookies is "not checked", since a browser with the cookie may get through.
- Every link is in exactly one count: `link_count = ok_count + broken_count + not_checked_count`.

## Limits, and how abuse is held back

- Per call: 100 links (60 on the page's own site, 15 on any other), 600 requests (180 to the page's own site and 40 to any other), 12 at a time, 12 seconds.
- Over all calls in one server process: three requests at a time and 240 a minute to one site. A site is the registrable domain, so subdomains share it. With several server processes the limit is per process.
- Sites behind one IP address share a looser limit: 180 requests per call, and six at a time and 480 a minute over all calls. A page may link to dozens of sites on one shared host or content network; 180 requests cover about 90 such links (robots.txt and a HEAD each). An IPv6 address counts by its /64, and a host with several addresses counts under each. The host is looked up once per call for this, apart from the lookup the connection makes.
- Every request for a link counts, each against the site it reaches: the page, each redirect hop, robots.txt, its second try after a failure, and each hop when robots.txt itself redirects (up to five). A redirect can lead to a host the page does not name, whose robots.txt is then read too. So neither a caller's own redirector nor many hosts whose robots.txt redirects to one victim gets around the 40. One link costs 1 to 9 requests in ordinary cases, which is why the call's total is 600 and not 300: before the review the 300 left robots.txt out.
- What robots.txt says is kept for an hour per host, five minutes when it could not be read. A read that one of these limits stopped is not kept.
- Not in these counts: reading the caller's own page, which works as in the other page tools (`safeFetch`, up to three redirects, robots.txt of each host). And if more than 1,000 other hosts push a robots.txt answer out of the shared cache between its check and the request, `safeFetch` reads it once more.
- 429, an anti-bot page and an unreadable robots.txt stop the host for this call. So does a 401 or 403 from a host that has answered nothing yet, or the third one from a host that has.
- Private addresses are refused by `safeFetch`, for the page, for links and for redirects. Headers from the caller are ignored.

- The page is hostile input read on the API's own thread. An address over 4,096 characters is not decoded, and a page has a fixed budget for character references and one for international host names (200,000 characters; a name longer than the DNS allows is not converted at all, in a link or a redirect). The worst pages tried, up to 16 MB, hold the thread for 0.3 to 0.4 s at a time. The first review found 14 s; the second found 0.85 s for host names, which now take about 0.1 s.

## Changed after the independent review of `bba9f643`

- Addresses are read as a browser reads them: the page's own character set (byte order mark, header, meta tag), raw bytes in a `Location` header, and no trimming of a no-break space. An address with a character lost in decoding, or a query with special letters on a page that is not UTF-8, is "not checked".
- `lib/safe-fetch.ts` had the same `Location` fault for every tool and has the same fix: one helper and one changed line. PR 1328 changes other lines of that function.
- `lib/robots-txt.ts` lets a tool count its own robots.txt requests. Other tools pass nothing and work as before.
- Before a host is called non-existent, the resolver is asked for an IPv6 address, because Node's lookup hides one on a server without IPv6.
- Cloudflare's hidden mail addresses are ignored like `mailto`. The page's own host counts as having answered. A login is never repeated, also not from an address that cannot be parsed. A link that was never requested has no status.

## Changed after the second independent review, of `fb7e870d`

- A robots.txt answered with HTTP 204 or 205 allows the host. The tool failed on it, and the shared cache then refused the host to every page tool for five minutes.
- The limit per IP address, and the limits on international host names, both above.
- A link that cannot be read is internal when it names no other host. It was always external, so `filter: internal` could say `complete` with a link missing. Under a `<base>` that names another host it is external.
- `broken_links` holds at most 200, with `broken_links_truncated`; `broken_count` covers all.

## Charging

The call is uncharged when the page cannot be read, is not HTML, has no web links in its HTML, or when not one of its links could be checked. Otherwise it is charged, also when some links are not checked; `complete` is then false and the summary says so.

## Tried live, 2026-12-24

IANA's example-domains page (26 links), the RFC Editor's home page (34), RFC 2606 (4), RFC 9110 (external links), three W3C pages. An old W3C history page gave 10 broken links; each was confirmed with curl. `example.com` has no link any more and asks not to be used for monitoring, so RFC 2606 is the known answer.

Receipt: `archive/receipts/2026-12-24-test-run-broken-link-check.json` (569 tests, 8 files). After CI found a refusal whose advice did not name its field: `archive/receipts/2026-12-24-test-run-broken-link-check-refusal-wording.json` (756 tests, 9 files). After the review: `archive/receipts/2026-12-24-test-run-broken-link-check-review-fixes.json` (740 tests, 10 files); 30 of its tests failed on `bba9f643`, and 16 newly planted faults were each caught. After the second review: `archive/receipts/2026-12-24-test-run-broken-link-check-review-2.json` (773 tests, 11 files); 15 planted faults were each caught.

## Open

- Founder, 2026-12-30: launch approved, with `processes_personal_data: false`, as for `link-extract`: the answer holds addresses and link labels, never page text. A label or address can name a person.
- Going on sale: after the merge and an onboarding run the tool is tested hidden, and the listing job (`lib/capability-promotion.ts`) lists it after its first green week: 40 results on five days, 95% passing. The clock starts at the first deploy after onboarding. The job wants recorded source terms; a tool that reads the caller's page has none, so the founder's yes is recorded by name in `APPROVED_CALLER_PAGE_TOOLS` (`lib/vendor-terms.ts`).
- After launch, the recording can move to `__fixtures__/upstream/` with `scripts/record-upstream.ts`. The recorder and its weekly check only accept tools in the public catalogue.
- Pages that say "not found" with status 200 count as working. This is stated as a limitation.
