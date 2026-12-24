Intent: build `broken-link-check` (€0.05), which reads one page the caller names, requests the addresses it links to and returns the broken ones. Not on sale: it needs review, a merge, an onboarding run and the founder's approval to launch.

## What is here

- `apps/api/src/capabilities/broken-link-check.ts`: reads the page, collects its links, gives each one a verdict, writes the answer.
- `apps/api/src/capabilities/lib/page-links.ts`: reads `<a href>` and `<area href>` out of HTML in one pass. `link-extract` uses a regular expression that misses unquoted and entity-coded addresses and is left as it is. A full parse5 parse was not used because a page can make its attribute check take minutes. The test compares the two on about 3,000 random pages.
- `apps/api/src/capabilities/lib/link-probe.ts`: the rules and limits for one link.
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

- Per call: 100 links (60 on the page's own site, 15 on any other), 300 requests (180 and 40), 12 at a time, 12 seconds.
- Over all calls in one server process: three requests at a time and 240 a minute to one site. A site is the registrable domain, so subdomains share it, and each redirect hop counts for the site it goes to, so a caller's own redirector does not get around it. With several server processes the limit is per process.
- robots.txt is read once an hour per host by the shared reader (twice when it fails), before the first request to that host. It is on top of the 300, and inside the three places per site. So a page with links to 100 hosts costs up to 100 robots.txt requests more, or 200 if all fail.
- 429, an anti-bot page and an unreadable robots.txt stop the host for this call. So does a 401 or 403 from a host that has answered nothing yet, or the third one from a host that has.
- Private addresses are refused by `safeFetch`, for the page, for links and for redirects. Headers from the caller are ignored.

## Charging

The call is uncharged when the page cannot be read, is not HTML, has no web links in its HTML, or when not one of its links could be checked. Otherwise it is charged, also when some links are not checked; `complete` is then false and the summary says so.

## Tried live, 2026-12-24

IANA's example-domains page (26 links), the RFC Editor's home page (34), RFC 2606 (4), RFC 9110 (external links), three W3C pages. An old W3C history page gave 10 broken links; each was confirmed with curl. `example.com` has no link any more and asks not to be used for monitoring, so RFC 2606 is the known answer.

Receipt: `archive/receipts/2026-12-24-test-run-broken-link-check.json` (569 tests, 8 files). After CI found a refusal whose advice did not name its field: `archive/receipts/2026-12-24-test-run-broken-link-check-refusal-wording.json` (756 tests, 9 files).

## Open

- **Founder:** launch, and the personal-data answer. Proposed `processes_personal_data: false`, as for `link-extract`: the answer holds addresses and link labels, never page text. A label or address can name a person.
- After launch, the recording can move to `__fixtures__/upstream/` with `scripts/record-upstream.ts`. The recorder and its weekly check only accept tools in the public catalogue.
- Pages that say "not found" with status 200 count as working. This is stated as a limitation.
