Intent: the ten tools that cut a host out of a domain or URL with a pattern of their own use the shared reader. Branch `claude/shared-host-reader`, after PR 1293, which gave the reader its limits.

## What changed

- `backlink-check`, `domain-reputation`, `email-deliverability-check`, `mx-lookup`, `trustpilot-score`, `website-to-company`, `whois-lookup` read the host with `toBareHost`. Ordinary values give the same host as before.
- `ssl-check`, `ssl-certificate-chain`, `company-tech-stack` read it with a new sibling, `toTypedHost` (`apps/api/src/lib/target-input.ts`), because the port, `www.` or the letter case matters there: `www.example.com` can have a certificate of its own.
- `ssl-certificate-chain` checks the port typed in `host` (it used to answer for 443), and refuses two different ports, unbilled. `company-tech-stack` uses the typed port for the page and leaves it out of the DNS names.
- `ssl-check` takes a port typed in `domain` when it is the port it checks (443). Any other is refused, unbilled, and the refusal names `ssl-certificate-chain`.
- Both certificate tools connect to an IPv6 address given in brackets.
- A value that holds no host (on several lines, a scheme or `www.` alone, a space or `%` in the name) or is over-long is refused before any lookup, unbilled, as the caller's to change (`requireHost`). An over-long one is told so.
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
- `archive/receipts/2026-12-23-test-run-shared-host-reader-review-2-before.json`, `archive/receipts/2026-12-23-test-run-shared-host-reader-review-2.json` and `archive/receipts/2026-12-23-test-run-shared-host-reader-review-2-mutations.json`: the same for the second review (ports, brackets, spaces and `%`, the refusal texts).
- `archive/receipts/2026-12-23-test-run-shared-host-reader-ipv6-before.json` and `archive/receipts/2026-12-23-test-run-shared-host-reader-ipv6.json`: the reader judges an IPv6 address with the URL parser instead of `node:net`, which `upstream-replay-contract.test.ts` does not allow in a file its recorded tools import. The first receipt is the version before that change.

## Next

The second review passed with small corrections, all made here. Merge. `dns-lookup` and `domain-age-check` also refuse an over-long value, with their own texts, which do not say that it is too long. No migration, no price change, nothing to do in production beyond the normal deploy.
