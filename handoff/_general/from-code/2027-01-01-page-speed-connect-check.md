Intent: page-speed-test also checks the address each part of a measured page was answered from.

# Page speed: the answering address is checked too

- The measuring process reports each new host and address the browser got an answer from. The API
  judges it with the same rule as every other fetch (`assertAllowedAddress` in
  `apps/api/src/lib/url-validator.ts`) and a refusal ends the run, not charged.
- Nothing more is requested for the page until that answer is in. Limits, load wait and scoring
  are unchanged, and the browser connects the way it did.
- Every run now ends the browser itself before the measuring process goes, and a report is sent
  only after that, so the page asks for nothing more once a run is over. Requests still waiting
  when the load wait ends are called off. The caller always gets the first error.
- The browser is ended with `Browser.crash`. Closing it let the page go on for a few
  milliseconds. Where core files are switched on, a crash writes one (about 45 MB on disk in a
  local test). Check `ulimit -c` in the browser service: it should be 0. If not, set it to 0 there.
- The measuring process gets 10 seconds to do this when a run ends without a report. One that is
  busy with a recording for longer is stopped as before, and the browser then ends by itself.
- Pages cannot start a service worker while they are measured. WebSocket connections follow the
  browser's own rules only, as before.
- `assertAllowedAddress` takes the address as Chrome writes it, so other browser tools can use it.
  A NAT64 address is judged by the IPv4 address inside it.
- After deploy: run `page-speed-test` once on an ordinary page and check that it returns a score.
  Then search the API's log for `page-speed-address-mismatch`. One now and then is a name with two
  answers. If ordinary pages cause it, the browser service reaches the web through something that
  reports an internal address: revert this change.
