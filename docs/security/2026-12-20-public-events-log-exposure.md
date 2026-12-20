# The public health-monitor event log showed internal identifiers

**Status:** closed, 2026-12-20. Internal record only; no outside notice, by
Petter's decision of 2026-12-20 (item 6 of
`docs/strategy/2026-12-20-audit-founder-approvals.md`).

## What was exposed

`GET /v1/public/ops/events` returned rows of `health_monitor_events` to anyone,
without a key. From 2026-08-14 that table also holds `alert_sent` rows, the
cooldown ledger of `lib/alert-once.ts`, and each of those rows carries its
alert key in `details.alert_key`. Some keys name an account or a payment:

| Alert key | Identifier in it | In use since |
|---|---|---|
| `revenue-heartbeat:<actor>:<last paid at>` | `user:<version>:<account uuid>`, or `x402:<version>:<payer hash>` | 2026-08-16 |
| `auto-topup-bad-charge-key:`, `auto-topup-recover-stuck:`, `closure-auto-topup-in-flight:` | account uuid | 2026-12-20, about six hours before the fix |
| `auto-topup-uncredited:`, `stripe-dispute:` | Stripe payment intent or dispute id | 2026-12-20, as above |

No name, email address, IP address, card detail, call input or call output was
in these rows.

## How much it matters

- An account uuid is a random internal id. No public endpoint maps it to a
  person or an email address, so a reader could not tell whose account it was.
  Under GDPR it is still pseudonymous personal data, because Strale can link it.
- The x402 payer hash is a keyed hash: SHA-256 over the wallet address with a
  server-held secret (`hashX402Payer` in `lib/attribution.ts`), cut to 16
  characters. Without the secret it cannot be matched to a wallet, even by
  hashing known payer addresses from the chain.
- Stripe payment intent and dispute ids open nothing without Strale's Stripe
  key.
- Combined with the timestamps, a reader could learn that some account had
  stopped paying, or that an auto-top-up had failed, at a given time. That is
  the real exposure: business signals about anonymous accounts.

## Who read it

Railway HTTP logs show 77 anonymous successful reads in the 30 days to
2026-12-20, from directory crawlers, browsers and curl. The logs do not keep
query strings, so we cannot tell whether any read reached the `alert_sent`
rows. Reads older than the logs Railway keeps cannot be checked.

## Risk assessment

Low. Under GDPR Article 33, a personal-data breach must be reported to the
supervisory authority unless it is unlikely to result in a risk to people's
rights and freedoms. Pseudonymous ids that no outsider can link to a person,
with no contact or financial detail, meet that test. No one is notified;
Article 33(5) asks that the breach still be documented, and this file is that
record.

## What was done

- strale-io/strale#1139 took the endpoint off the anonymous allowlist and the
  public OpenAPI paths (`lib/public-ops-allowlist.test.ts` guards it).
  Operators keep `/v1/internal/events`.
- Verified in production on 2026-12-20: an anonymous request answers 404.

## Lesson

A table that starts holding a new kind of row inherits every reader of that
table. When `alert-once.ts` reused `health_monitor_events` as its ledger, the
public reader of that table was not checked. Before writing a new kind of row
into an existing table, list who can read the table.
