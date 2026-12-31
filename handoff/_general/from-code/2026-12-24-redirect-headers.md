Intent: caller headers stay with the address they were sent for when a site redirects.

`followRedirects` in `apps/api/src/lib/safe-fetch.ts` sent the same headers to every address on a redirect route. Now, when the scheme, host or port changes, only headers that describe the request go along (`HEADERS_FOR_ANY_ADDRESS`: Accept, Accept-Language, Content-Type, User-Agent and similar). All others stay behind, because a header name such as `X-Acme-Key` cannot be recognised as a credential. A dropped header does not return on a later hop. The one exception is the same host moving from http to https on the standard ports.

`api-health-check` is the only tool that takes headers from the customer. The description of its `headers` input says what happens. An endpoint that redirects to another host and needs the header there now answers without it, usually with 401; the customer should send the final address. Signed webhooks do not follow redirects, and the supplier calls that use `safeFetch` with a key go to one fixed host.

Found and left:

- The request body is still sent on to the new address, and a POST stays a POST after a 301, 302 or 303. The fetch standard turns those into a GET without a body, and keeps the body only for 307 and 308. Changing it changes what the endpoint receives, so it is its own decision.

Merges cleanly with PR #1321, which adds the `callerHeaders` option: those headers are merged into the request before the redirect loop, so this rule covers them.

Evidence: `archive/receipts/2026-12-24-test-run-redirect-headers-before.json` (the new tests on `main`'s code) and `archive/receipts/2026-12-24-test-run-redirect-headers.json`. No live call was made.
