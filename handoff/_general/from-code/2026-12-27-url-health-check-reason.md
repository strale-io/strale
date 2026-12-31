# url-health-check says why a site could not be reached (2026-12-27)

- A site that cannot be reached is still a failed, unbilled call, as the guide
  `check-websites-after-deploy` promises. The error now gives the reason (host name does not resolve,
  connection refused, certificate, timeout) instead of fetch's bare "fetch failed". None of these
  counts against the tool, and a timeout is not retried.
- Next action: none.
