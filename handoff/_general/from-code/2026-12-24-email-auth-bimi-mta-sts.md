Intent: email-auth-check also reports BIMI, MTA-STS and TLS-RPT, as three separate facts, at the same price.

# email-auth-check: BIMI, MTA-STS and TLS-RPT

- No other tool gave these three. `email-deliverability-check` scores MX, SPF, DKIM, DMARC and one blocklist; its score is untouched.
- New output objects `bimi`, `mta_sts` and `tls_rpt`, each with its own `status`, the published record and a `reason`. Every earlier field keeps its name and meaning. `auth_summary` still comes from SPF and DMARC only.
- `not_published` is said only when the DNS answered. A failed lookup, or a policy file that could not be read, reads `could_not_check` with the reason; the rest of the answer is returned and charged as before. A failed SPF, DMARC, DKIM or MX lookup still fails the whole call, unbilled.
- The MTA-STS policy file is read from `https://mta-sts.<domain>/.well-known/mta-sts.txt` only when a valid DNS record names a policy: through `safeFetch` as a customer-directed read (robots.txt and blocks honoured), no redirects (RFC 8461 section 3.3), 64 KB.
- A policy host whose robots.txt disallows reading (proton.me on 2026-12-24) reads `could_not_check`. Senders do not read robots.txt for this file, so exempting it would be a data-access choice; this change does not make it.
- A policy host with a bad certificate also reads `could_not_check`: the robots.txt check comes first and does not pass on the certificate error.
- Time: each of the three facts gets 8 seconds in all, or the call's own limit less half a second when that is sooner; then it reads `could_not_check`. DKIM is asked beside them, not after them.
- "The policy host has no address in DNS" is said only when the name that failed is `mta-sts.<domain>`. When the host's robots.txt redirects to a dead name, a private address or a site we refuse, the answer is `could_not_check` with that reason.
- Records are read by each standard's own grammar: a space beside "=" is `invalid` for MTA-STS and TLS-RPT and allowed for BIMI. A BIMI logo with another image suffix is `invalid`; one with no suffix is `present` with a reason, because the file is not opened. A subdomain's near-miss BIMI record is set aside and the parent's is used.
- Provenance: an answer that asked for the policy file names both sources, each with its lane; the manifest declares the stricter lane. A DNS-only answer is labelled `primary_source`, `preferred`.
- The boot-time sync does not carry known answers. Until someone with production access runs `cd apps/api && npx tsx scripts/sync-known-answer-fixtures.ts --slugs email-auth-check` (`--dry-run` first), the live google.com suite does not check the new fields.
- This extends a tool already on sale, so it is not under the new-tools approval (DEC-20261223-A).
- Code: `apps/api/src/capabilities/lib/mail-domain-records.ts`. Tests: `apps/api/src/capabilities/email-auth-check.test.ts`, and `email-auth-check.policy-host.test.ts` beside it, which runs the real `safeFetch` and robots.txt check. Receipts: `archive/receipts/2026-12-24-test-run-email-auth-bimi-mta-sts-round-2-{before,after}.json`.
- No migration, env var or job. The manifest text, schema and limitations reach the database through the boot-time text sync; `packages/strale-capabilities/capabilities.json` changes at the next release.
- After deploy, check: `GET /v1/capabilities/email-auth-check` shows the new description, and one call for google.com returns `mta_sts.mode: enforce`.
