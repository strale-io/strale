# Weekly free-caller and listings checks

Run the two `docs/company/RECURRING.yaml` jobs together when due. Before starting, check open PRs and today's handoffs for a run already in progress. After completing each check, update its own `last_run` and evidence in the same PR. These are session due-list checks, not promises of an unattended scheduled run.

## Free callers

Use the read-only operator role (`openOperatorDb`, verifying `transaction_read_only=on`) and the canonical `monthlyFreeFunnel` implementation in `apps/api/src/lib/metrics/commercial.ts`. Keep financial and commercial aggregates in the private campaign workspace, not this public repository. Export no transaction rows, payer identities, IP hashes, customer inputs or raw client metadata.

Compare the last two complete UTC Monday-to-Monday weeks. Also record the rollout calendar window from 2026-10-28 and the trailing 90-day window. Report completed anonymous free calls, distinct IP-hash proxies, first-free signup cohorts and their observed paid conversions. State the end time for every window. Keep canonical totals and an explicitly labelled known-QA exclusion separate; never silently change the population. Do not sum distinct counts across monthly slices.

IP hashes are not people: shared networks, hash rotation, bots and untagged QA limit interpretation. A free-to-paid IP match is indicative, not proof of acquisition or causation. A partial rollout period is not comparable to the full 90-day baseline.

D10's baseline is two callers in 90 days; its success definition is ten comparable callers and at least two paid conversions. Preserve the 2026-12-12 review (45 days after rollout). If callers have not increased, follow the existing reviewed procedure to revert allowance and matching copy together. A weekly observation does not close the experiment or authorize a pricing change.

## Paying buyers by source

Nothing to run. The first daily business summary of each week that is delivered carries the table "Where paying buyers come from, by week" for the last full week and the week before (`apps/api/src/lib/metrics/payer-sources.ts`). It goes to the same private address as the rest of that email. It is not in the text posted to the agent bus. Read it before changing a distribution bet, and never copy its figures into this repository.

How to read it:

- Money is cash (DEC-20261220-A): x402 in full, wallet calls only for the part a top-up paid for. A failed call is not charged and not counted. A top-up paid back to the card stops counting as cash for the calls after it.
- Weeks run Monday to Monday in UTC, like the rest of the summary. Our own accounts and health probes are excluded by the same rule.
- A repeat buyer paid in some earlier week. Before the wallet records cover 90 days the line says "Unavailable".
- "Our side" counts failures from a missing setting, a timeout, a data source, our own accounts or a defect. Causes the error text does not show are on their own line.

- A source is the tool the call came through (MCP, a package, n8n, the Clay template). Failing that, it is the mark on the address the call used or the site it came from. For an account with neither, it is where the account signed up.
- "Unknown" and "not recorded" mean we got nothing we recognise. A wallet whose client is not on our short list is one of them.

What it cannot say, and shows as unknown or not recorded:

- which x402 directory sent a wallet, unless the address it called carried our tag or the directory names itself;
- which app an MCP client is, and whether an `npx strale-mcp` user found us on npm or elsewhere;
- connector calls from before this table shipped;
- where most website sign-ups came from: the site records it only for our tagged links;
- that two wallets, or a wallet and an account, belong to one person.

A tag not in `KNOWN_VENUES`, `PUBLISHED_SOURCE_TAGS` or the narrow MCP servers' list is printed as "other tag", because anyone can write one. Add a new tagged link to `PUBLISHED_SOURCE_TAGS` in `apps/api/src/lib/discovery-source.ts`. `apps/api/scripts/attribution-rollup.ts` stays for looking at discovery traffic by hand; it does not exclude our own accounts, so take buyers and revenue from the email.

## Listings

Read the distribution track register and the latest listings audit. Check authoritative current package metadata and the current official MCP registry entry, then Smithery (both known records), Glama server and connector, mcp.so, Context7, 402 Index, PulseMCP and Docker. Check known external submission PRs separately. Use honest identification when fetching public pages and respect source restrictions.

For each, save the URL, UTC observation time, response status, version where applicable, and visible stale description/domain claims. Paginate API results and filter to the actual Strale hostname before counting; search results can include other providers. Distinguish a prepared change, an open submission, a live listing, and verified ownership. A 404 on one guessed catalogue URL does not establish that Strale is absent everywhere. Authenticated application status without a receipt remains unverified.

Where available, record npm downloads for the same complete week. Label rolling PyPI windows separately; flag inconsistent counters instead of comparing them. Downloads, catalogue index sizes and listing counts are not customers. An unavailable usage counter is unknown, not zero. Attribution may use bounded existing source labels and canonical populations only; do not turn anonymous telemetry into outreach or infer channel revenue from downloads.

Correct stale internal status against the evidence. List outstanding external corrections without sending, publishing, claiming ownership, changing accounts or spending unless separately authorized. Preserve the founder's deferred ChatGPT business verification and paid connector verification.

FATF/reference-data freshness already runs through `config/reference-data.yaml` and the weekly-drift workflow; inspect the due register rather than adding a second job or resetting its dates without checking the source.
