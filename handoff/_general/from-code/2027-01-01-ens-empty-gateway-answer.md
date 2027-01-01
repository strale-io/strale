Intent: `ens-resolve` no longer bills an empty answer that came after the name's gateway failed.

- A contract can answer with the zero address or an empty text instead of reverting. `ens-resolve` read that as "no
  address" or "no avatar" and billed it. Inside `gateway.lookup` both are now null, so after a failed gateway the call
  fails, unbilled. Without a failed gateway an empty answer is billed as before.
- viem answers some batch queries itself (nested too deep, no batch, over its limits) without calling our `request`.
  `gateway.transport` compares the number of requests with the number the batch needed, without reading the answers, so
  those count as a failed gateway too. Both ENS tools use it. A hand-off over 64 KB is not read: an empty answer after it
  is unbilled.
- The failure is that of the latest hand-off. When a contract goes on to a second gateway and that one answers, an empty
  answer is a billed "no record", unless an earlier batch was answered only in part.
- `viem-client-ccip-read.guard.test.ts` reads the syntax tree. It accepts `ccipRead: false`, or the shared gateway client
  for both `ccipRead` and `transport`. It does not follow a value into another file.
