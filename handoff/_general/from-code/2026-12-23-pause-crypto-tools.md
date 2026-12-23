Intent: pause three crypto-data tools whose source's terms do not cover Strale's paid use, until replacements are found. Petter approved this on 2026-12-23 ("Pause the three crypto-data tools? - yes, see if we can find replacements").

Branch `claude/pause-crypto-tools`, built on `claude/pause-four-tools` (PR #1280). Builder lane; the master session reviews and merges. Replacement research runs separately.

## What changed

- `protocol-tvl-lookup`, `protocol-fees-lookup` and `stablecoin-flow-check` (EUR 0.02 each) are in DEACTIVATED. The boot sync clears is_active, visible and x402_enabled on the next deploy. Their manifests start with "Currently unavailable.".
- New startup-migration block 0189 (ledger M129, run every boot), with block 0181's shape and guards. It records the reasons and withholds any solution with one of the three as a step.
- `web3-protocol-health` (EUR 0.18) goes off sale through that block. Its three core steps are the paused tools; only the domain and certificate checks would be left.
- `web3-pre-trade` has been off sale since block 0171 (2026-12-21) and stays off at EUR 0.12. In the catalogue it loses the TVL step, the `protocol` input and every protocol claim. The five steps left list at EUR 0.13 together.
- No price changed.
- The DefiLlama hosts `api.llama.fi`, `stablecoins.llama.fi` and `bridges.llama.fi` are prohibited upstreams with a terms record, `config/vendors.yaml` has the vendor `held`, and its health probe is off through a new `held` flag on the PROVIDERS entry.
- Website: the protocol fees tool page text and the guide `/guides/defi-protocol-fees-api` are withdrawn. The guide address redirects to `/guides`. The crypto job line no longer says "protocol data".
- Approval record: `docs/strategy/2026-12-23-founder-approvals.md`.

## The trust index is a free page and was calling the source

`GET /v1/web3-assurance/trust-index` is free and public, and it was live although `POST /v1/web3-assurance` is switched off. For its ranking it called `api.llama.fi/protocols`, `api.llama.fi/hacks` and `api.llama.fi/protocol/<slug>`.

It now answers 503 `capability_unavailable` ("temporarily unavailable") before computing anything, `?force=true` included. No ranking is served from missing data.

What remains in `web3-assurance`: the checks `protocol-risk`, `cross-protocol-exposure` and `bridge-legitimacy` still exist, but reach the source only through `web3-assurance/lib/defillama-client.ts`, which refuses before any request. They report an error and no evidence. The public methodology lists them as "not currently offered". Text in `disagreement.ts` and code comments still names the source; none of it calls out.

## Evidence

- `archive/receipts/2026-12-23-test-run-pause-crypto-tools.json` (after)
- `archive/receipts/2026-12-23-test-run-pause-crypto-tools-postgres.json` (block 0189 against the real schema, with the files changed after review)
- `archive/receipts/2026-12-23-test-run-pause-crypto-tools-before.json` (the two new test files with only the block file added: 16 of 21 fail)

## Left alone, on purpose

- The three executors and their upstream-failure tests: they are paused, not deleted.
- Production's `web3-pre-trade` row. It still has the TVL step and the old texts, because catalogue edits do not reach existing rows. It is off sale, so nobody can buy it; relisting it needs a block that rewrites the row.
- History, cost reporting and frozen data: `ops-read.ts`, `free-upstreams.ts`, `seed-tests.ts`, the search fixture and golden queries, and `packages/strale-capabilities/capabilities.json` (regenerated at publish).
- No redirects for the pages `/tools/<slug>` and `/solutions/web3-protocol-health`: they drop out of the website at its next build, as for the tools paused earlier. A permanent redirect would hide a page that is meant to come back.

## Relisting a tool

One change does all of this for each slug:

1. Remove its DEACTIVATED entry. Otherwise the boot sync clears the flags again on every boot.
2. Add a later block, run once through its own ledger row (block 0178 is the pattern): set is_active, visible and x402_enabled to true and deactivation_reason to NULL, only where the reason is the one block 0189 wrote. Block 0189 then matches nothing.
3. Drop "Currently unavailable." from the manifest, and take the slug out of `DELISTED_AFTER_0124` in `startup-migrations.test.ts`.
4. Take the slug out of `PAUSED` in `crypto-data-tools-paused.test.ts`.
5. In `vendor-terms.data.json`, take the slug out of the old vendor's `capabilities`. Keep the hosts prohibited, and leave no URL of the old source in a relisted executor's code.
6. Add the new source to PROVIDERS and `config/vendors.yaml`, with its terms verified first.
7. `protocol-fees-lookup` only: restore the guide and the tool page text from this change's parent commit, rewritten for the new source. Remove the guide's row from `WITHDRAWN` in `apps/web/src/content/guide-fates.ts` and its line in `apps/web/public/_redirects`, or the redirect hides it. Undo the matching test edits.

`web3-protocol-health`: once its steps are back, or it is rebuilt on other tools, remove it from `DELISTED_SOLUTIONS` and add a block that switches the row on and clears the block 0189 reason.

The trust index and the three web3-assurance checks: move them to the new source and drop the refusal in `defillama-client.ts` with a new terms record.

## Next

After deploy, check production with public GETs:

- `GET /v1/capabilities/<slug>` answers 404 for all three, and `/x402/catalog` omits them.
- `GET /v1/solutions/web3-protocol-health` answers 404, and `/x402/catalog` omits it.
- `GET /v1/web3-assurance/trust-index` answers 503.
- The three capability rows and the `web3-protocol-health` row carry the block 0189 reason with their flags false (needs a database read).

Once the Railway deploy is verified, run the workflow `web-daily-rebuild.yml` by hand (Actions, "Website daily rebuild", Run workflow) instead of waiting for its nightly run. A build before the API deploy would bring the pages back. Then check the website:

- `/tools/protocol-tvl-lookup`, `/tools/protocol-fees-lookup`, `/tools/stablecoin-flow-check` and `/solutions/web3-protocol-health` are gone from the new build, and the sitemap lists none of them. Test each address with a throwaway query (`?x=1`), which must give 404: the bare address can keep serving the old page from Cloudflare's cache for up to a week. Redirects for off-sale pages are a separate change.
- `/guides/defi-protocol-fees-api` redirects to `/guides`, and the sitemap does not list it.
