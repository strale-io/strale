Intent: `ens-resolve` no longer bills an empty answer that came after the name's gateway failed.

- A contract can answer with the zero address or an empty text instead of reverting. `ens-resolve` read that as "no
  address" or "no avatar" and billed it. Inside `gateway.lookup` both are now null, so after a failed gateway the call
  fails, unbilled. Without a failed gateway an empty answer is billed as before.
- `viem-client-ccip-read.guard.test.ts` accepts only `ccipRead: false` or the shared gateway client.
