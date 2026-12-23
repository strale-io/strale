# A domain lookup that finds only mail or name-server records is charged (DEC-20261223-B)

Petter, 2026-12-23: **"charge the normal €0.03 when a domain lookup finds only
mail or name-server records."**

`dns-lookup` used to refuse a domain that has no A or AAAA record, even when it
had found that domain's mail or name servers. The refusal was not charged, and
it told the caller that the domain "may not exist". The round-4 work on failed
calls (strale-io/strale PR 1270) left this open, because an answer in place of
a refusal is a charge.

| The lookup finds | Result | Charged |
|---|---|---|
| An A or AAAA record | Normal result | Yes, as before |
| No address, but MX or NS records | Normal result; the address lists are empty | Yes (Petter's words) |
| No address, but TXT or CNAME records | The same | Yes (TXT: the build brief of the same day; CNAME: the session's reading) |
| The domain does not exist | Refusal | No, unchanged |
| The domain exists with no record of any type we look up | Refusal | No, unchanged |
| Any type our resolver did not answer | Failure | No, unchanged (PR 1270) |

He was told, and it stands:

- The free monthly lookups stay free.
- A domain that does not exist stays an unbilled refusal.

`dns-lookup` is a free-tier tool, so €0.03 is what an x402 payment is charged.
A call with an API key is not debited, and a call without one uses the free
monthly allowance. This decision does not change that.

Where it lands: `apps/api/src/capabilities/dns-lookup.ts`,
`manifests/dns-lookup.yaml`, and the tests on both rails in
`apps/api/src/routes/dns-lookup.billing.integration.test.ts`.
