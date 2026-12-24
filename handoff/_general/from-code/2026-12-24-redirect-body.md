Intent: a request body stays with the address it was sent for when a site redirects, and a POST becomes a GET where the fetch standard says so.

`followRedirects` in `apps/api/src/lib/safe-fetch.ts` sent the same method and body to every address on a redirect route. Now:

- After 301 or 302 a POST, and after 303 every method except GET and HEAD, goes on as GET without the body and without the headers that describe it.
- Any other redirect keeps the method and body while the address stays the same. "Same address" is `sameAddress` from PR #1328: same scheme, host and port, or the same host moving from http to https on the standard ports.
- When such a redirect would send the body to another address, `safeFetch` returns the 3xx answer instead of following it. This covers 307 and 308, and also 301 and 302 for PUT, PATCH and DELETE. `unfollowedRedirect(response, url)` says where it leads. That address first passes the same checks as a followed one (blocked sites, private addresses, scheme, robots.txt), so an address we refuse still throws, unbilled. A new caller that sends a body must treat a 3xx as an answer it can get.

`api-health-check` reports that redirect as its finding: `status_code`, `redirects_to` and a `note` to send the final address. A 3xx still counts as healthy by default, as before; `expected_status` changes that. When a redirect turned the caller's method into GET, the answer has `final_method`, `final_url` and a `note`, because the verdict is then about that GET. `safeFetch` passes this out through `onRequestTiming`, whose second argument is what the hop asked.

`uptime-check` sends no body but passes on the caller's method, so a POST after 301, 302 or 303 is now a GET there too, and an address that accepts only POST shows 405 instead of 200. The manifest says so. A monitor that checks such an address with POST will record one change after the deploy, without the site having changed.

Other callers that send a body through `safeFetch`: `canadian-company-data` (name search) and `backlink-check` (search and link resolving) each post to one fixed address and treat a 3xx as a failed supplier call. Signed callbacks and monitor alerts follow no redirects.

Merge order: stacked on PR #1328. The order is #1321, #1328, #1336, then this. Only `api-health-check.ts` conflicts with #1336, in three places: take #1336's side in all, then import `unfollowedRedirect` and `HopRequest`, declare `last` beside `networkMs` and set it in `onRequestTiming` of the endpoint's own request (not of the probe), and spread `afterRedirect(method, last)` into the failure answer. That merge was tried locally with #1336 at 639ffa0b; tsc and the 321 tests around it passed.

Evidence: `archive/receipts/2026-12-24-test-run-redirect-body-before.json` (the new tests on #1328's code: 24 of 69 fail) and `archive/receipts/2026-12-24-test-run-redirect-body.json`. No live call was made.

After review round 1 (the answer names the last request, and the target checks): `archive/receipts/2026-12-24-test-run-redirect-body-r2-before.json` (source of 7cbf2b7b: 9 of 48 fail) and `archive/receipts/2026-12-24-test-run-redirect-body-r2.json` (0 of 697).
