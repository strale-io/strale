Intent: bound how much of a caller's value the host reader, three free tools and the MCP search look at, and settle which hosts a failed call may name.

## What changed

- `apps/api/src/lib/target-input.ts` `toBareHost`: a value longer than 8,192 characters, a hostname longer than 253, or a value spread over several lines gives no host, so `dns-lookup` and `domain-age-check` refuse it. The dots and the path are cut without a repeating pattern. Ordinary values give the same host as before (2 million generated short values compared with the previous version, no difference).
- `bitcoin-address-validate` and `xrp-address-validate`: a value longer than any address or extended key is answered as invalid without being decoded, as before. One field can differ for Bitcoin: a value over 128 characters that passes the Base58 checksum now has `checksum_valid: false`; `valid` was already false.
- `json-repair`: the pattern that finds a code block no longer also matches the whitespace around it; the next line trims it. A document nested deeper than 128 levels, or whose indented text is over 5 million characters, is refused, unbilled, with what to change. The manifest says so as a limitation.
- `packages/mcp-server/src/tools.ts` `strale_search`: both search paths trim the query and read its first 200 characters, as the typeahead endpoint already did, without cutting an emoji in half. In the hosted `/mcp` at the next API deploy; in the npm package at its next release. No version bump here.

Follow-ups to the domain lookup change (#1279), from its review:

- `apps/api/src/lib/sanitize.ts`: an error that goes back to the caller keeps their own host only when they sent it in a host, domain, URL, website or email field the tool declares, and at most 16 such fields are read. A host sent in any other field is masked. A bundle has no such field list, so its stored error is masked in full, as its live answer already was.
- The same file masks more internal names (Railway proxy, Kubernetes, Consul, Docker, `.intra`, `.home.arpa`) and dotted code names, even when the caller sent them. The cost: a domain whose first label is `process` stays masked for its owner.
- `aggregateSolutionOutcome` in `apps/api/src/lib/execution-outcome.ts`: a bundle that is not charged because the domain has no address now says "no other check returned a result", and only when there was another check. It no longer gives a reason for the other checks.
- New test `apps/api/src/routes/caller-host-in-errors.integration.test.ts`: wallet, free with and without a key, batch and its replay, x402, the transaction lookup and A2A show the caller's own domain; the wallet and x402 audit bodies do not.

## Checked and left alone

`toFetchUrl`, the free tools not named above, `/v1/suggest`, the typeahead, slug suggestions, value recovery from the task text, the dispute email check and the A2A text part. Ten paid tools cut a host out of a value with a pattern of their own; they move to `toBareHost` in a separate PR.

## Evidence

- `archive/receipts/2026-12-23-test-run-input-limits-before.json`: the input tests on the code of `main`.
- `archive/receipts/2026-12-23-test-run-input-limits.json`: the same tests on this branch.
- `archive/receipts/2026-12-23-test-run-hosts-shown-before.json`: the follow-up tests on the code of `main`. Many of the failures there come only from the changed second argument of `sanitizeFailureReason`, so their number says little.
- `archive/receipts/2026-12-23-test-run-hosts-shown.json`: the same tests on this branch.
- 17 one-line changes to the code the tests cover, among them the five the review found uncovered, each make a test fail.

## Next

Independent review, then merge. Nothing to do in production beyond the normal deploy.
