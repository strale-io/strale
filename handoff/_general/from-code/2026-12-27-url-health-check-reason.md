# url-health-check says why a site could not be reached (2026-12-27)

- A site that cannot be reached is still a failed, unbilled call, as the guide
  `check-websites-after-deploy` promises. The error now gives the reason (host name does not resolve,
  connection refused, timeout) instead of fetch's bare "fetch failed", and it counts as the site's
  failure, not the tool's.
- Next action: none.
