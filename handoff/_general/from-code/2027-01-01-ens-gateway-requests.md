Intent: both ENS tools use one gateway client with limits that fit a paid call.

- `apps/api/src/lib/ens-gateway.ts` is viem's `ccipRead.request` built on `safeFetch`, used by `ens-resolve` and
  `ens-reverse-lookup`. https only; 3 URLs for one query, 8 requests, 6 s for one and 12 s for all in one run; 1 MiB for an answer.
  The retry after a gateway that did not answer is a new run, and both must fit POST /v1/do's 30 s.
- `ens-reverse-lookup` goes through the Universal Resolver, where viem answers null for a gateway that failed. That was
  billed as "no name" or "not verified". It now fails, unbilled, as the gateway's fault. So does an answer the contract
  rejects (`lookup` in `ens-gateway.ts`, with viem's `strict: true`). "No such record" is still a billed answer.
- `safeFetch` has a new option `httpsOnly`, checked on every redirect.
- The LayerZero reader has `ccipRead: false`. `viem-client-ccip-read.guard.test.ts` fails on a viem client that does not say.
- Not tried against real gateways. If names with long storage proofs fail, look at the 6 s and the 1 MiB first.
