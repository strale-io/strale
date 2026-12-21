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
Marknaden podcast episode "AI-agenter som shoppar: Vad står på spel?" with Erik
Wikander, founder of Wilgot, on agents that shop, the open standards emerging for
it and the new demands on companies that sell online.

This program is research. It creates no authority, commits no spend and builds
nothing. Its output is evidence in `docs/research/` and a ranked shortlist of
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

Read [tracks.yaml](tracks.yaml). T1 to T6 are research lanes that run in
parallel, each in its own child session and its own pull request, each ending in
one `docs/research/2026-12-21-agentic-commerce-<topic>.md` file. T7, the
synthesis, starts when all six have merged. T8, cheap validation of the top
candidates, starts after Petter has seen T7.

| Track | Lane | What it answers |
|---|---|---|
| T1 | Standards and protocols | What the emerging standards (agent checkout, agent payments, product feeds, agent identity, the MIT-linked open standard) require of merchants and of agents, and which of those requirements a tool can check or supply. |
| T2 | Rules and obligations | What laws and rules (EU and Sweden first, then UK and US) put on companies selling to or through agents, as concrete checkable obligations. |
| T3 | The merchant side | What merchants must do to be found and bought from by agents, who sells them help today, at what price, and which parts are a per-call tool or a monitor. |
| T4 | The shopping-agent side | What a shopping agent needs to know at the moment of choice (is this shop real, what does it cost landed, can it be returned, is the product safe) and which of that Strale can answer. |
| T5 | Payments, identity and trust | Agent identity, mandates, fraud and chargebacks, x402 in retail, and the verification jobs that sit between agent, merchant and payment network. |
| T6 | Market, demand and competitors | Adoption and demand evidence, who pays for tools, the Nordic scene (Wilgot and others), and who already sells tools to shopping agents. |
| T7 | Synthesis | Ranks every candidate from T1 to T6 on one scorecard and proposes a shortlist, bundles, monitors and cheap tests. |
| T8 | Validation | Cheap tests of the top candidates, after Petter has seen T7. |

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
  DEC-20261023-A (never / allowed with checks / preferred). Ideas in the never
  lane (scraping aggregators, getting round blocks, harvesting personal data)
  are listed as rejected with the reason, not proposed.
- No idea may use Strale's own transaction evidence for outreach
  (DEC-20260815-A).
- Each lane ends with an "Opportunities for Strale" table: the tool or monitor,
  who calls it, the job it does, the data source and its lane, build size
  (S/M/L), the price that would fit, demand evidence, who already offers it,
  and whether Strale's catalogue (GET https://api.strale.io/v1/capabilities and
  /v1/solutions) already covers part of it.
- One research file per lane, front matter per
  `docs/research/research.schema.json`, `npm run research:check` passing.
  Ideas stay in the research file; T7 alone writes to docs/company/IDEAS.md.
