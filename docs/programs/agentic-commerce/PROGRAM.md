---
doc_type: program-plan
authority_scope: none
program: agentic-commerce
status: active
started: 2026-12-21
owner: session
---

# Agentic retail commerce research program

Petter, 2026-12-21: "i would like to explore if there are opportunities for
strale to ride on this trend. i would like to set up a very thorough research
program to explore multiple directions to find opportunities in agentic retail
commerce for capabilities to build and make available." The trigger was the
Marknaden podcast episode "AI-agenter som shoppar: Vad står på spel?" (December
2026) with Erik Wikander of Wilgot, on agents that shop, the open standards
emerging for it and the new demands on companies that sell online (episode page,
read 2026-12-21:
https://www.borskollen.se/podcasts/marknaden/ai-agenter-som-shoppar-vad-star-pa-spel-med-erik-wikander-pa-fran-wilgot-ai).
That page's summary is AI-written; its claims are leads for L6 to verify, not
facts. The episode mentions an open standard for agentic commerce started at
MIT; L1 must identify it from a primary source or report that it could not.

This program is research. It creates no authority, builds nothing and commits
no spend beyond the existing weekly envelope (T3's tests only). Its output is evidence in `docs/research/` and a ranked shortlist of
capabilities. Anything it recommends building goes to Petter as a decision first
when it touches product direction, spend or public claims; otherwise it enters
the normal build queue under the Capability Onboarding Protocol.

## The question

Where can Strale, the global tool library that AI agents call and pay for per
call (DEC-20261023-B), earn money from agents that shop and from the merchants
that must get ready for them? Which tools would shopping agents, agent builders,
merchants and commerce platforms call, at €0.02 to €1.00 a call or as a paid
recurring monitor (DEC-20261220-B), from data Strale may lawfully use
(DEC-20261023-A)?

## Resume here

Read [tracks.yaml](tracks.yaml). T1 runs six research lanes in parallel, each
in its own child session and its own pull request, each ending in one
`docs/research/2026-12-21-agentic-commerce-<lane>.md` file. T2, the synthesis,
starts when all six have merged. T3, cheap validation of the top candidates,
waits for Petter to pick which candidates to test from the T2 shortlist; that
choice is recorded in a handoff or decision cited in tracks.yaml.

| Lane (T1) | What it answers |
|---|---|
| L1 standards | What the emerging standards (agent checkout, agent payments, product feeds, agent identity, and the open standard the episode says was started at MIT) require of merchants and of agents, and which of those requirements a tool can check or supply. |
| L2 rules | What laws and rules (EU and Sweden first, then UK and US) put on companies selling to or through agents, as concrete checkable obligations. |
| L3 merchant | What merchants must do to be found and bought from by agents, who sells them help today, at what price, and which parts are a per-call tool or a monitor. |
| L4 buyer-agent | What a shopping agent needs to know at the moment of choice (is this shop real, what does it cost landed, can it be returned, is the product safe) and which of that Strale can answer. |
| L5 trust | Agent identity, mandates, fraud and chargebacks, x402 in retail, and the verification jobs that sit between agent, merchant and payment network. |
| L6 market | Adoption and demand evidence, who pays for tools, the Nordic scene (Wilgot and others), and who already sells tools to shopping agents. |

| Track | What it does |
|---|---|
| T2 synthesis | Ranks every candidate from L1 to L6 on one scorecard and proposes a shortlist, bundles, monitors and cheap tests. |
| T3 validation | Cheap tests of the candidates Petter picks from the T2 shortlist. |

## Rules for every lane

- Plain English for a non-technical founder (docs/company/VOICE.md). Lead with
  the answer.
- Every fact carries a source URL and the date it was true. Standards and
  products in this area change month to month: say when something is announced
  but not live, and when a claim comes only from a vendor's own marketing.
  Never invent a standard, a law, a company, a number or a quote. Say "I don't
  know" where the evidence runs out.
- Read only: no sign-ups, no emails, no forms, no posts, no paid tools, no
  contact with anyone.
- Every capability idea names its data source and its lane under
  DEC-20261023-A (never / allowed with checks / preferred; full conditions in
  `docs/strategy/2026-10-23-data-access-risk-rule-proposal.md`). Ideas in the
  never lane are listed as rejected with the reason, not proposed. The never
  lane, as the rule words it: access behind a login or paywall, or through
  fake or borrowed accounts; getting around blocks; harvesting or reselling
  people data, whether Strale collects it or buys it from a vendor (lawful
  AML/KYB screening and registry-published officer and owner facts excepted); platforms
  that forbid automated access and enforce it, listed in
  `apps/api/src/lib/tos-blocklist.ts`, and their data bought from a vendor
  (except the platform's own licensed API or SERP data); commercial
  aggregators and credit-data sites, even per call; resale against vendor
  terms; media as content. For an idea that reads a named site per call (not a
  customer-directed single fetch), the lane checks whether that site forbids
  and enforces against automated or agent access; if it does, the idea is
  rejected and the site is flagged as a blocklist candidate.
- Customer-data boundary (DEC-20260815-A): no outreach derived from Strale's
  transaction evidence; Strale's own telemetry may give anonymous product
  insight only; named prospects come only from public research or from
  customers who registered; a payment is not a relationship.
- A compliance-specific product idea (L2, L5) stays behind the
  customer-discovery gate of DEC-20260812-A (affirmed by DEC-20261023-B). A
  data service Strale would build itself must meet the engineering bar of
  DEC-20260428-B. Lanes name which ideas these apply to.
- Each lane ends with an "Opportunities for Strale" table: the tool or monitor,
  who calls it, the job it does, the data source and its lane, build size
  (S/M/L), the price that would fit, demand evidence, who already offers it,
  and whether Strale's catalogue (GET https://api.strale.io/v1/capabilities and
  /v1/solutions) already covers part of it.
- One research file per lane, front matter per
  `docs/research/research.schema.json`, `npm run research:check` passing.
  Ideas stay in the research file; T2 alone writes to docs/company/IDEAS.md.
