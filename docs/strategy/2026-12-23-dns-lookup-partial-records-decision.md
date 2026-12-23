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
| No address, mail or name servers, but TXT or CNAME records | Refusal | No, unchanged |
| The domain does not exist | Refusal | No, unchanged |
| The domain exists with no record of any type we look up | Refusal | No, unchanged |
| Any type our resolver did not answer | Failure | No, unchanged (PR 1270) |

He was told, and it stands:

- The free monthly lookups stay free.
- A domain that does not exist stays an unbilled refusal.

`dns-lookup` is a free-tier tool, so €0.03 is what an x402 payment is charged.
A call with an API key is not debited, and a call without one uses the free
monthly allowance. This decision does not change that.

An alias (CNAME) of a name that no longer exists falls under the refusals: the
CNAME is its only record.

**Bundles.** The approval is for the lookup's own price. A bundle such as
`website-security-audit` (€0.45) also runs `dns-lookup`, and on a domain with
only mail servers its other checks all fail. Before this decision nothing in
that run succeeded and it was free. It stays free: a bundle is not charged when
its only result is a lookup that found no address. One rule in
`apps/api/src/lib/execution-outcome.ts` decides this for every bundle, on both
the wallet and the x402 rail. When any other check returned a result, or the
lookup found an address, the bundle is charged as before.

Where it lands: `apps/api/src/capabilities/dns-lookup.ts`,
`manifests/dns-lookup.yaml`, and the tests on both rails in
`apps/api/src/routes/dns-lookup.billing.integration.test.ts`.
