Intent: email-auth-check also reports BIMI, MTA-STS and TLS-RPT, as three separate facts, at the same price.

# email-auth-check: BIMI, MTA-STS and TLS-RPT

- No other tool gave these three. `email-deliverability-check` scores MX, SPF, DKIM, DMARC and one blocklist; its score is untouched.
- New output objects `bimi`, `mta_sts` and `tls_rpt`, each with its own `status`, the published record and a `reason`. Every earlier field keeps its name and meaning. `auth_summary` still comes from SPF and DMARC only.
- `not_published` is said only when the DNS answered. A failed lookup, or a policy file that could not be read, reads `could_not_check` with the reason; the rest of the answer is returned and charged as before. A failed SPF, DMARC, DKIM or MX lookup still fails the whole call, unbilled.
- The MTA-STS policy file is read from `https://mta-sts.<domain>/.well-known/mta-sts.txt` only when a valid DNS record names a policy: through `safeFetch` as a customer-directed read (robots.txt and blocks honoured), no redirects (RFC 8461 section 3.3), 64 KB, 8 seconds in all.
- A policy host whose robots.txt disallows reading (proton.me on 2026-12-24) reads `could_not_check`. Senders do not read robots.txt for this file, so exempting it would be a data-access choice; this change does not make it.
- A policy host with a bad certificate also reads `could_not_check`: the robots.txt check comes first and does not pass on the certificate error.
- Code: `apps/api/src/capabilities/lib/mail-domain-records.ts`. Tests: `apps/api/src/capabilities/email-auth-check.test.ts`.
- No migration, env var or job. The manifest text, schema and limitations reach the database through the boot-time text sync; `packages/strale-capabilities/capabilities.json` changes at the next release.
- After deploy, check: `GET /v1/capabilities/email-auth-check` shows the new description, and one call for google.com returns `mta_sts.mode: enforce`.
