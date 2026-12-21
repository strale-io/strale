Intent: DEC-20261220-B layer 1 — cut paid-tool failures that are ours (digest 2026-12-14 to 12-20: 1037 of 7410 attempts).

Fixed in claude/failed-calls-fixes:
- url-to-text, base64-encode-url, tech-stack-detect: network errors and non-ok statuses now go through targetUnavailable (structured target fault, unbilled, not counted against the tool).
- screenshot-url: Browserless "Navigation timeout" and a narrow set of net::ERR_* (DNS, refused/reset/timed-out, address, cert/SSL) are target faults, not retried; goto waits for networkidle2 instead of networkidle0 (unverified live).
- Classifier: Anthropic SDK shapes: credit balance and key errors classify as config in the digest and outcomeFromError files them fault strale, not counted against the tool (empty credit must not trip breakers); overloaded_error is upstream and does count (a real vendor failure); plain 4xx and ENOTFOUND on a caller's URL are caller_input; digest lifts a bare leading status code.

Left, with reason:
- address-geocode: our 1 req/s Nominatim queue overflows under batches; a second geocoder is a vendor/spend decision for Petter.
- domain-age-check / whois-lookup: unsupported TLDs (e.g. .so) are real coverage gaps; WHOIS not testable from the sandbox.
- dns-lookup ETIMEOUT: cause not established; no change.
- brazilian-company-data 429, image-to-text empty errors: not examined.

## Post-deploy check (screenshot-url networkidle2)
networkidle2 is not verified live. After deploy, screenshot a few beacon-heavy pages and SPAs; compare failure rate and PNG size before and after. A blank-image guard is optional and not built.
