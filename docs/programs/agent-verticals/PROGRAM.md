---
doc_type: program-plan
authority_scope: none
program: agent-verticals
status: complete
started: 2026-12-21
owner: session
---

# Agent verticals research program

Petter, 2026-12-21, while the agentic retail program was running: "can we also
consider if there are other verticals than online shopping we should explore in
depth? don't let this interfer with the existing research programme though.
this would be in addition".

This program runs beside [agentic-commerce](../agentic-commerce/PROGRAM.md)
and does not change it: its lanes have their own branches, files and child
sessions, and they never edit that program's files. Retail is out of scope
here because that program covers it.

Like that program, this is research. It creates no authority, builds nothing
and spends nothing. Its output is evidence
in `docs/research/` and a ranked list of verticals and capabilities. Anything it
recommends building goes to Petter first when it touches product direction,
spend or public claims.

## The question

Outside online shopping, in which sectors are AI agents starting to act and pay
on someone's behalf, and where would they, or the businesses getting ready for
them, call Strale's tools per call or as a paid monitor, from data Strale may
lawfully use (DEC-20261023-A)?

## Resume here

Read [tracks.yaml](tracks.yaml).

- **T1 (screen):** one lane scores a broad list of sectors on the same
  scorecard and recommends three or four for deep dives.
- **T2 (deep dives):** one lane per chosen sector, in parallel. The master
  session picks the sectors from T1's ranking and tells Petter, who can swap
  any of them.
- **T3 (synthesis):** compares the chosen sectors with each other and with the
  retail program's shortlist.

Sectors T1 must at least consider:

- travel and hospitality booking
- business purchasing and supplier onboarding
- restaurant and meal delivery (grocery retail stays with agentic-commerce)
- insurance, lending and account opening
- property sales and rentals
- logistics, freight and parcel shipping
- cross-border trade and customs
- event and transport ticketing
- cars, mobility and EV charging
- energy, telecom and subscription switching
- hiring and staffing
- legal and accounting services
- public tenders
- advertising buying
- software and API buying by agents (Strale's own market)
- healthcare and pharmacy
- crypto and on-chain agents

T1 may add any sector it finds evidence for.

## Scorecard (T1, and again in T2)

1. **Live activity:** is there evidence that agents act or pay in this sector
   now? Score on live use; list pilots and announcements separately, marked
   as such, so an early sector is not dropped unseen.
2. **Pull for checkable facts:** does the sector need facts an agent or a
   business must check before acting (who the counterparty is, licences,
   rules, prices, availability)?
3. **Fit with Strale:** fit with the global tool library and the official-source
   data flagship (DEC-20261023-B), and overlap with the live catalogue.
4. **Data lane:** the DEC-20261023-A lane of the data the tools would need.
   Mostly never-lane counts against the sector.
5. **Price and repeat use:** prices that fit, and whether calls repeat or can
   become paid monitors (DEC-20261220-B). Prices above the €0.02–€1.00 band
   are allowed in research but are marked "above current band (founder
   decision)".
6. **Regulatory weight:** whether rules create the demand. Sectors with heavy
   regulation, such as health and finance, say which gates they would hit:
   DEC-20260812-A customer discovery, DEC-20260428-B engineering bar, and
   personal data.
7. **Competition and defensibility.**

## Rules for every lane

The lane rules of the agentic-commerce program apply unchanged, see the "Rules
for every lane" section of
[its PROGRAM.md](../agentic-commerce/PROGRAM.md#rules-for-every-lane):

- read only;
- sourced and dated facts;
- the DEC-20261023-A lane for every idea, with a rejected list;
- the customer-data boundary;
- the compliance gates;
- the "Opportunities for Strale" table;
- one research file per lane with `npm run research:check` passing.

Files are named `docs/research/<date>-agent-verticals-<lane>.md`. Only T3
writes to `docs/company/IDEAS.md`.
