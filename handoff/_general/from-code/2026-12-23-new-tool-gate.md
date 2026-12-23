Intent: record Petter's standing approval for new tools (DEC-20261223-A) and make its conditions a check.

Branch `claude/new-tool-gate`, draft PR. Nothing deployed, nothing published.

**Recorded.** `docs/strategy/2026-12-23-new-tools-standing-approval.md` has Petter's words, our reading (marked as ours) and what stays with Petter. CLAUDE.md, CHARTER.md, AGENTS.md and the `onboard-capability` skill point to it. The two skill copies had drifted; the `.agents` one is now the same as the `.claude` one.

**Checked by code.** `npm run new-tools:check` runs on every pull request. It looks only at tools with no manifest at the merge base with main, and refuses one that misses a condition on terms, tests, website, external text or price. `npm run tool:verify-live -- <slug>` compares seven public surfaces with the manifest after launch. It spends nothing.

**After review.** The onboarding workflow runs the check in its own job before the database step, for tools added after the check landed; `keyword-rank-batch` and `us-carrier-check` are older and pass through. It is not run for limitation text. DEC-20261221-B is annotated as amended. Receipts: `archive/receipts/2026-12-23-test-run-new-tool-gate-review-pass-after.json`, `-review-fail-before.json` and `archive/receipts/2026-12-23-sweep-new-tool-gate-review-existing.json`.

**After the second review.** The terms check is now a plain scan: every web address in any text of the files a tool reaches needs a terms record, or a line with a reason in `NOT_REQUESTED` (`scripts/new-tool-upstreams.mjs`). Following a request back to its address is only an aid: where it finds no written host, the manifest needs one sentence, `upstream_note`, which the check prints for the reviewer. It no longer sends anyone to Petter, and it stops after a fixed number of steps. An onboarding run now also refuses a manifest whose file name is not its slug. Receipts: `archive/receipts/2026-12-23-test-run-new-tool-gate-delta-pass-after.json`, `-delta-fail-before.json` and `archive/receipts/2026-12-23-sweep-new-tool-gate-delta-existing.json`.

**Left to a person.** Whether the quoted sentence allows resale, whether the source is official or licensed, whether the tests prove anything, whether the tool is a sanctions-type list, and whether it brings a new fixed cost. The check also cannot see some requests; `scripts/new-tool-fetches.mjs` lists them.

**Existing tools.** None of the 362 would pass today; they are not held to it. Counts per condition: `archive/receipts/2026-12-23-sweep-new-tool-gate-delta-existing.json`. Tests: `archive/receipts/2026-12-23-test-run-new-tool-gate-pass-after.json`, `-fail-before.json` and `-api.json`.

**Next.**
- A new tool that calls the AI model cannot pass until Anthropic's terms are recorded in `vendor-terms.data.json`. There is no record today.
- No existing terms record has a `deciding_quote`. The first new tool to use a recorded source adds it, after reading the terms again.
- Tools already on main but not yet live, `us-carrier-check` included, are not covered by the check.
- PR #1241 shortens CLAUDE.md and AGENTS.md and will conflict with the lines added here.
