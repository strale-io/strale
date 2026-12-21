Intent: DEC-20261220-B layer 1 — cut paid-tool failures that are ours (digest 2026-12-14 to 12-20: 1037 of 7410 attempts).

Fixed in claude/failed-calls-fixes:
- url-to-text, base64-encode-url, tech-stack-detect: network errors and non-ok statuses now go through targetUnavailable (structured target fault, unbilled, not counted against the tool).
- screenshot-url: Browserless "Navigation timeout" and net::ERR_* are target faults; goto waits for networkidle2 instead of networkidle0 (unverified live).
- Classifier: Anthropic SDK shapes (credit balance, auth, permission, overloaded) now config/upstream; plain 4xx and ENOTFOUND on a caller's URL are caller_input; digest lifts a bare leading status code.

Left, with reason:
- address-geocode: our 1 req/s Nominatim queue overflows under batches; a second geocoder is a vendor/spend decision for Petter.
- domain-age-check / whois-lookup: unsupported TLDs (e.g. .so) are real coverage gaps; WHOIS not testable from the sandbox.
- dns-lookup ETIMEOUT: cause not established; no change.
- brazilian-company-data 429, image-to-text empty errors: not examined.
