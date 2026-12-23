Intent: bound how much of a caller's value the host reader, three free tools and the MCP search look at, and settle which hosts a failed call may name.

## What changed

- `apps/api/src/lib/target-input.ts` `toBareHost`: a value longer than 8,192 characters, a hostname longer than 253, or a value spread over several lines gives no host, so `dns-lookup` and `domain-age-check` refuse it. The dots and the path are cut without a repeating pattern. Ordinary values give the same host as before (2 million generated short values compared with the previous version, no difference).
- `bitcoin-address-validate` and `xrp-address-validate`: a value longer than any address or extended key is answered as invalid without being decoded. The answer is the one it gave before.
- `json-repair`: the pattern that finds a code block no longer also matches the whitespace around it; the next line trims it.
- `packages/mcp-server/src/tools.ts` `strale_search`: both search paths read the first 200 characters of the query, as the typeahead endpoint already did. In the hosted `/mcp` at the next API deploy; in the npm package at its next release. No version bump here.

Follow-ups to the domain lookup change (#1279), from its review:

- `apps/api/src/lib/sanitize.ts`: an error that goes back to the caller keeps their own host only when they sent it in a host, domain, URL, website or email field the tool declares, and at most 16 such fields are read. A host sent in any other field is masked. A bundle has no such field list, so its stored error is masked in full, as its live answer already was.
- The same file masks more internal names (Railway proxy, Kubernetes, Consul, Docker, `.intra`, `.home.arpa`) and dotted code names, even when the caller sent them.
- `aggregateSolutionOutcome` in `apps/api/src/lib/execution-outcome.ts`: a bundle that is not charged because the domain has no address now says "no other check returned a result", and only when there was another check. It no longer gives a reason for the other checks.
- New test `apps/api/src/routes/caller-host-in-errors.integration.test.ts`: wallet, free with and without a key, batch and its replay, x402, the transaction lookup and A2A show the caller's own domain; the wallet and x402 audit bodies do not.

## Checked and left alone

`toFetchUrl`, the other free tools, `/v1/suggest`, the typeahead, slug suggestions, value recovery from the task text, the dispute email check and the A2A text part: each is either anchored or already length-bounded.

## Evidence

- `archive/receipts/2026-12-23-test-run-bound-host-input-before.json`: the new tests on the previous code.
- `archive/receipts/2026-12-23-test-run-bound-host-input.json`: the same tests on this branch.

- `archive/receipts/2026-12-23-test-run-caller-hosts-in-errors-before.json`: the follow-up tests on the code of #1279.
- `archive/receipts/2026-12-23-test-run-caller-hosts-in-errors.json`: the same tests on this branch.
- 17 one-line changes to the code the tests cover, among them the five the review found uncovered, each make a test fail.

## Next

Independent review, then merge. Nothing to do in production beyond the normal deploy.
