Intent: make `email-deliverability-check` query only a blocklist whose terms do not bar our use.

## What changed
- Spamhaus ZEN and Barracuda are no longer queried. SpamCop stays. Spamhaus' free public servers are for non-commercial use; Barracuda's pages answered HTTP 403, so its terms are unread.
- When SpamCop gives no usable answer, the call still returns the mail-record result: `blacklisted` is null, the 20 blocklist points are left out, and an issue says so. Before, all lists failing failed the call unbilled. A resolver that is down altogether still fails the call unbilled.
- Only an answer in 127.0.0.0/8 counts as a listing, apart from 127.0.0.1 and 127.255.255.x.
- The lookup has its own resolver: 2 s per try, 2 tries, 6.5 s in all.
- A domain with only IPv6 addresses, or with none, returns `blacklisted: null` and no blocklist points instead of false.
- Startup block 0183 (M123) narrows the `email-audit` bundle copy, once, guarded on its exact live text. `solution-catalogue.ts` matches. 0181 and 0182 belong to other open branches.
- Description, output schema and a new limitation name SpamCop as the one list checked. They reach production through the boot-time manifest text sync, not a block.
- `vendor-terms.data.json` has rows for SpamCop (`unverified`), Spamhaus (`prohibited`) and Barracuda (`unverified`, unused). DQ-52 asks Petter about SpamCop.

## Evidence
- `archive/receipts/2026-12-23-test-run-email-check-blocklists-before.json`
- `archive/receipts/2026-12-23-test-run-email-check-blocklists-after.json`
- `archive/receipts/2026-12-23-test-run-email-check-review-before.json`
- `archive/receipts/2026-12-23-test-run-email-check-review-after.json`

## Open
- DQ-52: SpamCop's pages never say whether a lookup answer may be passed on in a paid tool.
- The tool's older limitation talks about SMTP checks; the tool does none.
- The blocklist check uses the domain's own first IPv4 address, not its mail servers' addresses.
- After deploy: read the served description, limitations and one live output, and the `email-audit` text from `GET /v1/solutions/email-audit`.
