# Growth: what to do next, and what needs Petter (2026-12-19)

Status: **decided 2026-12-19.** Petter approved all seven decisions in session ("i dont want to do any calls. but i agree with the rest"). See "Petter's answers" below.
Prepared under the growth plan Petter approved in session on 2026-12-19 ("i approve the plan").
No spend, nothing sent, posted or published without his yes.

## The short version

- **Where we are:** EUR 140 in the week 7–14 December from 15 payers. Six repeat payers bring almost all of it, and one buyer is about half. The M1 rung in `docs/company/GOALS.md` is EUR 230 a week with at least 5 payers; the long goal is about EUR 1,700 a week, about 12 times today.
- **What the research says:** the money comes from a few API-key accounts that run big days. x402 has grown about 5 times on paper, but little of it is real agent spending, and no Strale x402 resource has more than 4 payers. Company data for agents got more crowded since October.
- **So:** grow the accounts that already pay, get into one marketplace that bills for us (Composio Instant Tools), and clean up how Strale is described in the places that still carry old claims. Keep x402 at maintenance cost.

## Five bets, in order

| # | Bet | Who | Cost | First check |
|---|---|---|---|---|
| 1 | **Make paying accounts spend more:** a batch endpoint for the most used company lookups, a bonus on larger top-ups, auto top-up | Session builds; pricing inside the EUR 0.02–1.00 band is the session's call | EUR 0 | weekly spend per account cohort (anonymous) after 4 weeks |
| 2 | **Apply to Composio Instant Tools** as a provider (company data, validation, screening) | **Petter:** it may mean a partner agreement | EUR 0 to apply | do they accept, and on what billing terms |
| 3 | **Clean up how Strale is presented** (list below) | Session fixed what it can; about 10 founder logins left | EUR 0 | re-read every surface after |
| 4 | **Say the free allowance out loud:** "300 free calls a month on 11 tools, no signup" on the site, README and listings; decide on 1,000 after 4 weeks | Session | EUR 0 | free-to-paid conversion in the weekly free-callers check |
| 5 | **Fill gaps buyers already asked for**, from free official sources: SEC company financial facts first, then patents (EPO sign-up needed), then official statistics | Session builds, dark-launched first | EUR 0 | payers on the new tools after 30 days |

**Not doing:** cutting prices to match USD 0.004 x402 rivals (the category is tiny at any price), a cheap sanctions tier (needs a spend decision, and buyers have not shown up), content marketing or launch campaigns, and buying US private-company data now (priced above the band; demand comes from one buyer).

> Changed 1 January 2027 by DEC-20270101-A: content marketing is allowed on our own site and on
> platforms where we already have an account, when every fact has a source and a date.

## Decisions for Petter

1. **Composio Instant Tools: apply?** Recommendation: **yes.** Fill in the partner form with about 15 tools at list price and ask what their "company-managed billing" terms are. Form: https://composio.dev/partnerships/toolkit/instant. It may bind Moonlighter AB to their terms, so it is your call.
2. **The old website copy at strale-frontend.pages.dev:** it still says "trust layer" and "independently tested" and is open to search engines. Recommendation: **switch it off** in Cloudflare (Workers & Pages, project `strale-frontend`, Settings, delete or disable). Two minutes.
3. **Data Legion, partnership call:** they sell company data and also personal emails and mobile numbers. Recommendation: **reply that we are interested in company data only**, never personal contact data (our data-access rule puts reselling people data in the "never" lane). The session can draft the reply in your voice.
4. **Clay experiment (D9):** its end date, 13 December, passed with no result. Recommendation: **stop it.**
5. **Stripe/Tempo machine payments (MPP):** a new rail. Recommendation: **not now**; x402 shows the market is still small.
6. **402 Index:** the session can fix 309 uncategorised listings and retire 263 old paths, but the claim token is not in Bitwarden. Recommendation: **yes**, add it under `STRALE_402INDEX_CLAIM_TOKEN` (test tier).
7. **Third-party integrations with broken actions:** the Activepieces Strale piece calls an endpoint that answers 401, and the Pipedream app calls a deleted endpoint (404), so actions fail for their users. Recommendation: **yes, let the session prepare fix PRs** (after the Distribution PR pre-flight); you open them from your GitHub account.

## Petter's answers (2026-12-19)

All seven are approved, with one condition: **no calls or meetings.** Every contact goes by email or web form.

1. Composio Instant Tools: yes. The application goes in through the partner form; the prepared answers are task 9 on the ChatGPT tasks page.
2. strale-frontend.pages.dev: yes, as a 301 redirect to https://strale.io rather than a delete, so nothing is lost (ChatGPT task 2; not done yet).
3. Data Legion: yes, by email only. Company data only, no person endpoints, ask about resale terms and data origin, decline the call. Petter sends it himself.
4. Clay experiment D9: stopped. *Reopened 2 January 2027 (DEC-20270102-R).*
5. Stripe/Tempo MPP: not now.
6. 402 Index: yes; Petter adds the claim token to Bitwarden himself (never through an AI tool).
7. Activepieces and Pipedream fixes: yes. Prepared in `docs/company/drafts/distribution/06-third-party-fixes/`; Petter opens the PRs from his GitHub account (ChatGPT tasks 10 and 11).

Petter does not want to do the clicking himself; the founder click-list below is written up as tasks for the ChatGPT agent, which shows each change before saving and never types passwords, pays or accepts terms.

## Founder click-list (about 90 minutes in total, most useful first)

1. Cloudflare: switch off `strale-frontend` (decision 2).
2. Google Search Console: change of address strale.dev to strale.io (bus item, about 10 min).
3. MCP registry: run the publish workflow for the three narrow servers (bus item, about 10 min).
4. mcp.so, Glama (resync from repo), Context7 (re-index), Smithery: replace old "quality-scored, verified" text with the one-liner below and link https://strale.io (bus item, about 25 min).
5. npm: deprecate `strale-fallback` and `@petter_lindstrom/strale`; deprecate or republish `strale-beacon-mcp` and `create-strale-agent` (about 10 min).
6. dev.to: an update banner on the three SQS and trust-layer articles, and the profile link to https://strale.io (about 10 min).
7. n8n Creator Portal and Zapier submission (bus items, about 45 min).
8. awesome-remote-mcp-servers, Cline and Cursor submissions. Docker is closed: its registry was archived on 16 December (bus item, about 20 min).
9. G2 AI marketplace: claim the listing and fix the "290+ verified APIs" title.
10. GitHub topics: drop trust, quality and eu-ai-act; add company-data, kyb, agent-tools.

One-liner for every listing: "Hundreds of pay-per-call tools for agents: company records, screening, validation, web reading."

## Already fixed by the session (this PR)

- The test row "Test" (EUR 2.50, no steps) is removed from the public solutions list.
- The MCP server card no longer claims "EU AI Act" and "GDPR" compliance, and links the right GitHub repository; same link fix in `/llms.txt` and the strale-capabilities README.
- The privacy page drops the retired "Payee Assurance" name, says "Switzerland" (not "EU") for Dilisense, and describes company-enrich as reading the website at the domain the caller gives rather than "web-scraped".
- uptime-check, one of the best-selling x402 tools, now shows an example output in its x402 listing (its old example failed its own schema).
- The directory-submission guide marks Docker as closed.

## Bus queue, cleaned up

Close: GitHub About line (#6503456509; the live About text is already correct). Merge the 402 Index half of #6792149993 into done (domain claimed). Park until x402 shows more payers: x402scan wallet (#6492178598) and the Bazaar featured-tier address (#6493139521). Park: audio transcription (#6509759108). Everything else stays, with the click-list order above for the growth items.

## Sources

Research notes from this session (baseline, demand and competitors, channels and partners, presentation audit of 34 problems on about 30 surfaces) are summarised here; the raw notes were session scratch files. Revenue figures are from the daily business summary emails, which hold no customer identities in this document.
