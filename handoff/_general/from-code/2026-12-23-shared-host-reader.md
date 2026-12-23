Intent: the ten tools that cut a host out of a domain or URL with a pattern of their own use the shared reader. Branch `claude/shared-host-reader`, after PR 1293, which gave the reader its limits.

## What changed

- `backlink-check`, `domain-reputation`, `email-deliverability-check`, `mx-lookup`, `trustpilot-score`, `website-to-company`, `whois-lookup` read the host with `toBareHost`. Ordinary values give the same host as before.
- `ssl-check`, `ssl-certificate-chain`, `company-tech-stack` read it with a new sibling, `toTypedHost` (`apps/api/src/lib/target-input.ts`), because the port, `www.` or the letter case matters there: `www.example.com` can have a certificate of its own.
- `ssl-certificate-chain` checks the port typed in `host` (it used to answer for 443), and refuses two different ports, unbilled. `company-tech-stack` uses the typed port for the page and leaves it out of the DNS names.
- A value that holds no host (over-long, on several lines, a scheme or `www.` alone) is refused before any lookup, unbilled, as the caller's to change (`requireHost`).
- The reader names the host a URL parser would fetch: a web scheme counts whatever its slashes, a backslash ends the host, and the last `@` ends the sign-in. `website-to-company` refuses a value whose page is on another host than the domain it looks up.
- A query, a fragment, a sign-in or, in the tools that use `toBareHost`, a port is no longer taken for part of the host.
- `toBareHost` keeps a bare IPv6 address whole. It used to take the last group for a port.
- `apps/api/src/lib/sanitize.ts`: stack frames are removed from an error text in one pass. The result is meant to be the same; `sanitize.test.ts` holds the cases.
- `sanitize.ts` leaves `example.com`, `example.org`, `example.net` and their subdomains readable. Our own refusals name them as the thing to send, and the caller read "'domain' must be a hostname such as [service]." A name that only contains one, and every other host, is masked as before.
- Four test files used those names or subdomains of them as stand-ins for a host that must stay hidden (a vendor's, or a caller's in the audit record). They now use reserved `.test` names; what they expect is unchanged.

## Evidence

- `archive/receipts/2026-12-23-test-run-shared-host-reader-before.json`: the six changed or nearby test files on the code of `main`.
- `archive/receipts/2026-12-23-test-run-shared-host-reader.json`: the same tests on this branch. The "reads the same host as before" cases pass on both.

- `archive/receipts/2026-12-23-test-run-shared-host-reader-review-1-before.json` and `archive/receipts/2026-12-23-test-run-shared-host-reader-review-1.json`: the tests added after the first review, on the version that was reviewed and on the corrected one. `archive/receipts/2026-12-23-test-run-shared-host-reader-review-1-mutations.json`: deliberate faults in the new code, all caught.

## Next

Independent review and merge. No migration, no price change, nothing to do in production beyond the normal deploy.
