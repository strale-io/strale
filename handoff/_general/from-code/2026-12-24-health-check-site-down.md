Intent: api-health-check says "unhealthy", with the cause, when the site itself is down, instead of "robots.txt could not be read".

`api-health-check` runs as `customer_directed_fetch`, so robots.txt is read before the endpoint, and a site that is down failed there. Now, when robots.txt gave no answer at all, the tool asks whether the endpoint answers, the way `uptime-check` does (`purpose: "availability_probe"`, nothing of the customer's headers or body, no content used). No answer there either: `is_healthy: false` with the cause. An answer: the robots.txt refusal stands, unbilled. A robots.txt that answers with a rule or a server error is still a refusal, and the endpoint is not asked.

Second fault, same tool: the caller's `timeout` started before robots.txt was read. A robots.txt slower than the timeout used it up, and the answer was a billed `is_healthy: false`, "timeout", without the endpoint having been asked. `safeFetch` now has `siteTimeoutMs`: the clock stands still while robots.txt is read, on every hop, and covers all hops and the reading of the answer. Reading robots.txt keeps its own limit (5 seconds, tried twice). Only `api-health-check` uses the option. `uptime-check` and `url-health-check` do not read robots.txt, so they did not have the fault.

- For the reviewer: asking a site whose robots.txt gave no answer follows the same reading of DEC-20261023-A as `uptime-check`. No page content is read or returned.
- A call can now take longer than before: up to about 10 seconds for robots.txt per host, plus the caller's `timeout`.
- Evidence: `archive/receipts/2026-12-24-test-run-health-check-site-down-before.json` (source as in #1321, 16 of 191 fail) and `archive/receipts/2026-12-24-test-run-health-check-site-down.json` (0 of 273 fail). Five mutants, all caught. Sources are stubbed; nothing was called live.

After review round 1:

- The extra question follows a redirect only when the customer's own request is the same one: GET or HEAD, no headers. Before, an endpoint that sends visitors without a login to another host was judged by that host.
- `couldNotAsk` in `capabilities/lib/site-probe.ts`, shared with `uptime-check`: a connection that failed on Strale's side (`EAI_FAIL`, `ENETUNREACH`, `EAFNOSUPPORT`, `EADDRNOTAVAIL`, `EMFILE`, `ENFILE`, `ENOBUFS`, `ENOMEM`, `ENETDOWN`, `EPERM`, `EACCES`) is unbilled and retryable, as `EAI_AGAIN` already was. With several addresses, only when every attempt failed that way, and the cause shown is then the site's own. Codes that a caller's site can also cause (name servers that fail, IPv6 only) do not count against the tool; a machine without sockets does.
- `response_time_ms` counted the first redirect step twice when the second host was down. Fixed.
- The manifest says to send `timeout_seconds` at least 11 seconds longer than `timeout` when `timeout` is above 19000.
- `lib/execution-routing.ts`: the comment said the 15-second transaction limit covers the executor. It covers only the reservation since `executeSync` was split. `scripts/audit-execution-routing.ts` and a test title in `execution-routing.test.ts` still describe the old situation; not changed here.
- Evidence: `archive/receipts/2026-12-24-test-run-health-check-site-down-r2-before.json` (source of f0b7e5c8: 37 of 120 fail, 18 on what the tools answer and 19 because the shared helper did not exist) and `archive/receipts/2026-12-24-test-run-health-check-site-down-r2.json` (0 of 397). Seven planted faults, the reviewer's three included, all caught.
