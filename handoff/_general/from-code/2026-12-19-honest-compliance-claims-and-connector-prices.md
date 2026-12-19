Intent: stop Strale overstating its compliance coverage (solutions catalogue, audit records, audit page), and show each tool's price in the Claude connector's search.

# Honest compliance claims and connector prices (2026-12-19)

## Why

Petter asked where Composio's toolkit page got its description of Strale and
whether Strale misrepresents itself anywhere. Composio's SOC 2 / ISO 27001
lines are its own boilerplate about Composio (on every toolkit page), but our
own surfaces did overstate:

- `GET /v1/solutions` served `compliance_coverage` rows saying Strale supports
  SOC 2 and EU AI Act Article 14 (human oversight), plus per-step timestamps
  and "every data point" claims a run does not record.
- Every audit record said "Full execution logging", "Complete processing
  record" and, for AI tools, "Article 14: Human oversight classification
  documented", although every call runs with `human_oversight: "autonomous"`.
  It offered GET/DELETE access on free-tier rows that have no owner, and said
  "No human review required", which is the customer's call.
- x402 audit records claimed AI Act Articles 12, 13 and 50 on algorithmic
  calls too (the Y-9 gate was never applied to that builder).
- The public `/audit` page ticked the same list, Article 14 included, titled
  the record "Verified" and labelled an input hash "Integrity".

This is promise-audit row P-035 in
`docs/research/2026-11-06-customer-promise-inventory.md` (research file left
as is; it is evidence, not a status register).

## What changed

Three commits on `claude/trusting-goldberg-cjgehu`:

1. Connector search shows each tool's price (DEC-20261219-A, recorded in
   CLAUDE.md). `packages/mcp-server/src/tools.ts`, tests in
   `apps/api/src/routes/mcp-connector.test.ts`, `docs/claude-connector.md`.
2. Startup block 0156 removes the SOC 2 and Article 14 rows from the 36
   solutions that carry them and rewrites seven texts to what is recorded;
   `seed-solutions.ts` generates the same texts. Tested on a copy of live
   `/v1/solutions`: 72 row changes on run 1, 0 on run 2, 0 mismatches.
3. Audit statements (P-035): one shared module,
   `apps/api/src/lib/audit-regulation-text.ts`, used by `lib/do/audit.ts`
   (success and failure) and `routes/x402-gateway-v2.ts`; x402 now gates the
   AI Act block on non-algorithmic calls; Article 14 removed from
   `compliance-profile.ts`; the `/audit` page checklist, heading, notice and
   fingerprint label narrowed in `apps/web`. The page shows its EU AI Act
   rows only for records with an AI step. x402 records no longer name
   GET/DELETE endpoints (their rows have no account, so both answer 404).

Independent reviews (fresh read-only agents): price display PASS WITH NITS,
nits 1-5 fixed (null-price wording, free-tier wording for connected accounts,
`price` alias mentioned, docs no longer say "same as the catalogue" for
free tools, qualified record key for DEC-20260304-A). P-035 PASS WITH NITS,
findings 1, 3, 4, 5 fixed and 2 fixed for x402. Not changed: `/v1/do`
free-tier rows still carry `access_endpoint` / `deletion_endpoint`; the
builder cannot tell an anonymous call from a keyed one, and the GDPR text
beside them now says "For calls made with an API key".

Historical audit rows are untouched: `audit_trail` is hashed as stored, so new
wording only applies to new rows and old rows still verify.

## Verification

- New `apps/api/src/lib/audit-regulation-claims.test.ts`: 6 of 8 fail against
  the old builders, all pass now. Web test in
  `apps/web/test/functional-pages.test.ts`. x402 characterization snapshot
  updated (only `regulations_addressed` and `human_oversight_description`).
- `startup-migration-0156.test.ts` fails against the old seed generator.
- tsc clean, migration ledger ok, design check ok.

## After deploy

- `GET /v1/solutions`: no element with `framework` SOC 2 or reference
  "Article 14" (DEC-20260504-C).
- Connector search on `https://api.strale.io/mcp/connector` shows prices.
- A new `/v1/do` audit for an AI tool carries no `article_14`.

## Still open

- Third-party listings repeat old "quality score / verified" wording:
  Pipedream and Activepieces need upstream PRs; Glama and mcp.so need
  Petter's account edits (bus #6876166366).
- The Composio email (Petter sends it himself), then log it in OUTBOX.
- `env-template-generate` mislabelled `algorithmic` (P-039) is separate.

## Verified in production (2026-12-19, 17:11 Stockholm)

- PR 1127 merged as 8934371f; `GET /health` reported commit 8934371fb554 at 16:11:33 UTC.
- `GET /v1/solutions`: 95 solutions, 36 with compliance coverage, none naming SOC 2 or Article 14.
- Connector `strale_search` for "vat validate" returns `price_cents` on every result (2, 2, 2, 25, 150).
- OUTBOX: DataCircle's remaining EUR 10 recorded (EUR 30 in total); the Composio message, sent by
  Petter through Composio's public contact form, logged as `composio-toolkit-partnership`.
- Next: Petter asked for growth research and a review of how Strale is presented on every
  platform; the plan is drafted in session and waits for his approval.
