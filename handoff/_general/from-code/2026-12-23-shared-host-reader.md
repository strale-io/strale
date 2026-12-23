Intent: the ten tools that cut a host out of a domain or URL with a pattern of their own use the shared reader. Branch `claude/shared-host-reader`, after PR 1293, which gave the reader its limits.

## What changed

- `backlink-check`, `domain-reputation`, `email-deliverability-check`, `mx-lookup`, `trustpilot-score`, `website-to-company`, `whois-lookup` read the host with `toBareHost`. Ordinary values give the same host as before.
- `ssl-check`, `ssl-certificate-chain`, `company-tech-stack` read it with a new sibling, `toTypedHost` (`apps/api/src/lib/target-input.ts`), because the port, `www.` or the letter case matters there: `www.example.com` can have a certificate of its own, and the certificate on port 443 is no answer for `example.com:8443`.
- A value that holds no host (over-long, on several lines, a scheme alone) is refused before any lookup, unbilled, as the caller's to change (`requireHost`).
- A query, a fragment, a sign-in or, in the tools that use `toBareHost`, a port is no longer taken for part of the host.
- `toBareHost` keeps a bare IPv6 address whole. It used to take the last group for a port.
- `apps/api/src/lib/sanitize.ts`: stack frames are removed from an error text in one pass. The result is meant to be the same; `sanitize.test.ts` holds the cases.
- `sanitize.ts` leaves `example.com`, `example.org`, `example.net` and their subdomains readable. Our own refusals name them as the thing to send, and the caller read "'domain' must be a hostname such as [service]." A name that only contains one, and every other host, is masked as before.
- Four test files used those names or subdomains of them as stand-ins for a host that must stay hidden (a vendor's, or a caller's in the audit record). They now use reserved `.test` names; what they expect is unchanged.

## Evidence

- `archive/receipts/2026-12-23-test-run-shared-host-reader-before.json`: the six changed or nearby test files on the code of `main`.
- `archive/receipts/2026-12-23-test-run-shared-host-reader.json`: the same tests on this branch. The "reads the same host as before" cases pass on both.

## Next

Independent review and merge. No migration, no price change, nothing to do in production beyond the normal deploy.
