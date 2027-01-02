# Ideas

Append-only inbox. Not a task list (that's `docs/plan/PLAN.md`)
and not research (that's `docs/research/`, see its `README.md`). One line
per idea, oldest first, never edited in place — a status change is a new
line, not a rewrite of the old one.

Line shape, checked by `npm run research:check`:

```
- YYYY-MM-DD · <status: inbox | considered | promoted | dropped> · <one line> [· → <research file or DEC id>]
```

- `inbox` — captured, not yet looked at.
- `considered` — looked at, no action yet (parked, not forgotten).
- `promoted` — became real work. Must name a target: a `docs/research/*.md`
  file name or a `DEC-*` id that exists.
- `dropped` — looked at, decided against. A one-line reason belongs in the
  text field, not a separate line.

## Inbox

- 2026-09-26 · inbox · US private-company lookup: most names sent to us-company-data are correctly refused (SEC EDGAR covers public filers only, and the names asked for are mostly private firms) — find a licensed source for private US company basics that fits DEC-20261023-A (formerly DEC-20260428-A)
- 2026-10-27 · inbox · A "watch this company" endpoint that calls the customer back when a register status changes, so re-screening stops depending on the customer's scheduler (build only after re-check templates show recurring use) · → 2026-10-27-distribution-strategy.md
- 2026-10-27 · inbox · An open-source reference agent (supplier check or lead research) that runs on Strale end to end, the pattern GPT Researcher used for Tavily · → 2026-10-27-distribution-strategy.md
- 2026-10-27 · inbox · A one-line agent install: a hosted SKILL.md at a stable URL plus "set up <url>" prompt, as Delegate and AgentCash do · → 2026-10-27-distribution-strategy.md
- 2026-10-27 · inbox · Serve MPP alongside x402 on the same routes (mppx wraps an x402 server) to reach Stripe's directory and the mpp.dev list; a new rail, so Petter's call · → 2026-10-27-distribution-strategy.md
- 2026-10-27 · inbox · A company-lookup and sanctions tool contributed to crewai-tools, which has no company-registry or sanctions tool among its 108; only with real CrewAI code and tests, and only after the MCP route shows CrewAI users exist · → 2026-10-27-distribution-strategy.md
- 2026-10-31 · inbox · No refund route exists: crediting a wallet is a direct money-path write, which is founder-gated with no grant key installed, so the platform cannot make a customer whole without the founder running SQL — a gap the charter does not expect, since DEC-20260815-A delegates refunds to the platform. Found when 45¢ of wrong answers from the Serper goto-link incident could not be credited back
- 2026-11-23 · inbox · Patent lookup from an official source: the page readers are asked for Google Patents pages and every such call is correctly refused (its terms prohibit automated access); `patent-search` is unlisted because its only path is disallowed by robots.txt. EPO Open Patent Services and USPTO's open data are official and free at low volume: check their terms, then rebuild the tool on one of them · → handoff/_general/from-code/2026-11-23-checkin-morning.md
- 2026-12-21 · inbox · Shortlist 1 of 7: make the existing supplier packs rank for procurement searches (kyb-essentials-{cc}, invoice-verify-{cc}, and vendor-onboard for Swedish suppliers only); search ranking and golden queries only, no build, no compliance wording · → 2026-12-21-agent-verticals-synthesis.md
- 2026-12-21 · inbox · Shortlist 2 of 7: US carrier check from the FMCSA census file (€0.05), then a capped re-check monitor; read the FMCSA and data.transportation.gov terms first; company data, so held by DEC-20261220-B until a buyer appears · → 2026-12-21-agent-verticals-synthesis.md
- 2026-12-21 · inbox · Shortlist 3 of 7: weekly supplier re-check monitor (VAT, status, insolvency; €0.30–€0.75 per supplier per run, capped); company data, held by DEC-20261220-B; the sanctions part is behind the DEC-20260812-A gate · → 2026-12-21-agent-verticals-synthesis.md
- 2026-12-21 · inbox · Shortlist 4 of 7: "who runs this shop or seller" check, web address to legal entity via imprint, registry, VIES and domain age (€0.15–€0.50); company data, held by DEC-20261220-B · → 2026-12-21-agent-verticals-synthesis.md
- 2026-12-21 · inbox · Shortlist 5 of 7: MCP server change monitor (€0.02–€0.05 per run, capped) · → 2026-12-21-agent-verticals-synthesis.md
- 2026-12-21 · inbox · Shortlist 6 of 7: tender winner check from a TED award notice (about €0.50, an assumption); needs new code to read award notices and winner fields; TED notice-data licence unconfirmed; company data, held by DEC-20261220-B · → 2026-12-21-agent-verticals-synthesis.md
- 2026-12-21 · inbox · Shortlist 7 of 7: product feed and markup check against the ChatGPT feed spec, UCP and Google return and shipping markup (€0.05–€0.25) · → 2026-12-21-agent-verticals-synthesis.md
- 2027-01-02 · dropped · Sell a company's adverts from the Google, Meta and TikTok ad libraries: Google's terms forbid selling the data, TikTok limits it to supervision and research, and Meta's general terms point the same way (its ad library terms could not be read) · → 2027-01-02-ads-and-follower-counts.md
- 2027-01-02 · considered · Sell a company's follower and post counts on social media: YouTube's API terms seem to forbid it and our never list closes most other platforms; one vendor allows resale but leaves every claim with us; not now, Petter's call · → 2027-01-02-ads-and-follower-counts.md
