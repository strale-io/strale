Intent: a request body stays with the address it was sent for when a site redirects, and a POST becomes a GET where the fetch standard says so.

`followRedirects` in `apps/api/src/lib/safe-fetch.ts` sent the same method and body to every address on a redirect route. Now:

- After 301 or 302 a POST, and after 303 every method except GET and HEAD, goes on as GET without the body and without the headers that describe it.
- Any other redirect keeps the method and body while the address stays the same. "Same address" is `sameAddress` from PR #1328: same scheme, host and port, or the same host moving from http to https on the standard ports.
- When such a redirect would send the body to another address, `safeFetch` returns the 3xx answer instead of following it. This covers 307 and 308, and also 301 and 302 for PUT, PATCH and DELETE. `unfollowedRedirect(response, url)` says where it leads. A new caller that sends a body must treat a 3xx as an answer it can get.

`api-health-check` reports that redirect as its finding: `status_code`, `redirects_to` and a `note` to send the final address. A 3xx still counts as healthy by default, as before; `expected_status` changes that.

Other callers that send a body through `safeFetch`: `canadian-company-data` (name search) and `backlink-check` (search and link resolving) each post to one fixed address and treat a 3xx as a failed supplier call. Signed callbacks and monitor alerts follow no redirects.

Merge order: stacked on PR #1328. PRs #1321 and #1336 touch the same import line in `api-health-check.ts`: take their import and add `unfollowedRedirect`. Everything else merges by itself; the merge with #1336 was tried locally, and tsc and the 249 tests around it passed.

Evidence: `archive/receipts/2026-12-24-test-run-redirect-body-before.json` (the new tests on #1328's code: 24 of 69 fail) and `archive/receipts/2026-12-24-test-run-redirect-body.json`. No live call was made.
