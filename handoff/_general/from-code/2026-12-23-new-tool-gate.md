Intent: record Petter's standing approval for new tools (DEC-20261223-A) and make its conditions a check.

Branch `claude/new-tool-gate`, draft PR. Nothing deployed, nothing published.

**Recorded.** `docs/strategy/2026-12-23-new-tools-standing-approval.md` has Petter's words, our reading (marked as ours) and what stays with Petter. CLAUDE.md, CHARTER.md, AGENTS.md and the `onboard-capability` skill point to it. The two skill copies had drifted; the `.agents` one is now the same as the `.claude` one.

**Checked by code.** `npm run new-tools:check` runs on every pull request. It looks only at tools with no manifest at the merge base with main, and refuses one that misses a condition on terms, tests, website, external text or price. `npm run tool:verify-live -- <slug>` compares seven public surfaces with the manifest after launch. It spends nothing.

**Left to a person.** Whether the quoted sentence allows resale, whether the source is official or licensed, whether the tests prove anything, whether the tool is a sanctions-type list, and whether it brings a new fixed cost.

**Existing tools.** None of the 362 would pass today; they are not held to it. Counts per condition: `archive/receipts/2026-12-23-sweep-new-tool-gate-existing.json`. Tests: `archive/receipts/2026-12-23-test-run-new-tool-gate-pass-after.json`, `-fail-before.json` and `-api.json`.

**Next.**
- A new tool that calls the AI model cannot pass until Anthropic's terms are recorded in `vendor-terms.data.json`. There is no record today.
- No existing terms record has a `deciding_quote`. The first new tool to use a recorded source adds it, after reading the terms again.
- The six manifests waiting for onboarding from May, and `us-carrier-check`, are already on main, so the check does not cover them.
- PR #1241 shortens CLAUDE.md and AGENTS.md and will conflict with the lines added here.
