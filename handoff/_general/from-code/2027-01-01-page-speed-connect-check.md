Intent: page-speed-test also checks the address each part of a measured page was answered from.

# Page speed: the answering address is checked too

- The measuring process reports each new host and address the browser got an answer from. The API
  judges it with the same rule as every other fetch (`assertAllowedAddress` in
  `apps/api/src/lib/url-validator.ts`) and a refusal ends the run, not charged.
- Nothing more is requested for the page until that answer is in. Limits, load wait and scoring
  are unchanged, and the browser connects the way it did.
- `assertAllowedAddress` takes the address as Chrome writes it, so other browser tools can use it.
- After deploy: run `page-speed-test` once on an ordinary page and check that it returns a score.
  A "restricted address" failure for an ordinary page would mean that the browser service reaches
  the web through something that reports an internal address; revert this change then.
