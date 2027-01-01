Intent: page-speed-test also checks the address each part of a measured page was answered from.

# Page speed: the answering address is checked too

- The measuring process reports each new host and address the browser got an answer from. The API
  judges it with the same rule as every other fetch (`assertAllowedAddress` in
  `apps/api/src/lib/url-validator.ts`) and a refusal ends the run, not charged.
- Nothing more is requested for the page until that answer is in. Limits, load wait and scoring
  are unchanged, and the browser connects the way it did.
- A run that ends without a report (a refusal, or out of time) now ends the browser itself before
  the measuring process goes, so nothing that was still waiting for an answer is sent. Requests
  still waiting when the load wait ends are called off. The caller always gets the first error.
- Pages cannot start a service worker while they are measured. WebSocket connections follow the
  browser's own rules only, as before.
- `assertAllowedAddress` takes the address as Chrome writes it, so other browser tools can use it.
  A NAT64 address is judged by the IPv4 address inside it.
- After deploy: run `page-speed-test` once on an ordinary page and check that it returns a score.
  Then search the API's log for `page-speed-address-mismatch`. One now and then is a name with two
  answers. If ordinary pages cause it, the browser service reaches the web through something that
  reports an internal address: revert this change.
