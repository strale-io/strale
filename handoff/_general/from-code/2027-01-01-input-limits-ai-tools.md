Intent: an AI tool must never cost more to run than it earns, however long the input is. And repricing one tool must not change the price of a bundle.

**Limits.** `apps/api/src/capabilities/lib/input-limits.ts` holds them, `registerCapability` applies them before the tool runs, and the manifests state them. `ai-input-cost.test.ts` sends every AI tool its longest accepted input and fails above 70% of the manifest price. It sends each input as text, as a list, as an object and as thousands of short entries, because `fake-data-generate`, `changelog-generate` and `web-extract` had no limit on a list. It also sends white space in front of one character: the limits first ignored the spaces around a text, and eight tools pass them on. They now count every character sent. A new tool, a new field or a lower price without a fitting limit fails there.

**Two tools work differently.** `pii-redact` (8,000 characters) and `risk-narrative-generate` (12,000) also size the answer to what is left of the budget after the text, so text with more tokens per character gets less room or is refused before the call. As a step of a bundle, which has its own price, they take more (`lib/bundle-step.ts`): `risk-narrative-generate` 120,000 as before, `pii-redact` 20,000, which was 100,000.

**Over 70%, never over the price.** `prompt-compress`, `env-template-generate`, `readme-generate` and `translate`, at the longest input in the densest script. Their answer is long too. They are named in the test.

**When an answer is cut off.** `risk-narrative-generate` now refuses, without a charge, when the AI's answer does not fit. Before, the call was charged for the calculated assessment that takes its place. In a bundle that assessment is still used, and `provenance.fallback_reason` says `llm_output_cut_off`.

**PDFs.** They are counted as if they filled the AI's reading window, because nothing limits the pages. At today's prices every tool that takes a PDF covers that.

**How the cost is counted.** `lib/ai-budget.ts` estimates tokens from characters, on the high side. It is an estimate, not the supplier's own count: an unusual script can hold up to three tokens in a character.

**Live text.** The boot sync writes the new input fields for every tool except `risk-narrative-generate`; block 0217 (ledger M156) writes that one.

**Repricing.** `POST /v1/admin/reprice` used to recompute the price of every bundle with the tool in it from an old formula. It now leaves bundle prices alone and moves only the published sum of the parts. Send `recompute_bundles: true` for the old behaviour. The warning in `2026-12-23-officer-pep-price.md` is no longer needed.

**Way back.** Revert the pull request. The sync puts the old input fields back at the next start; only the one sentence written by block 0217 stays until a new block changes it.

**After deploy.** `GET /v1/capabilities/email-draft` and `/v1/capabilities/risk-narrative-generate` must show "Up to 6,000 characters" and "Up to 12,000 characters", and `/v1/capabilities/fake-data-generate` "Up to 8,000 characters in all".
