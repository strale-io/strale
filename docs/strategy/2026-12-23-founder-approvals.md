# Founder approvals, 2026-12-23

The Strale master session asked Petter: "Should I pause the Brazilian company lookup
and the three holiday and business-day tools until their sources are replaced?" Petter
replied in session on 2026-12-23: **"Pause all four tools"**.

The upstream terms of these four paid tools do not permit Strale's use. Under
DEC-20261023-A that is a never lane item: reselling against vendor terms. Deactivating
revenue earners is founder-gated (DEC-20260812-A), and this reply is that approval.

| Tool | Price | Why | Route back |
|---|---|---|---|
| `brazilian-company-data` | EUR 0.05 | Calls ReceitaWS. Clause 8 of its terms (https://receitaws.com.br/terms.pdf, read 2026-12-23): "Os dados retornados através das APIs podem ser utilizados apenas para benefício próprio do usuário, não sendo permitida qualquer comercialização através de outros sites ou qualquer outro meio." | A source of Brazilian CNPJ register data whose terms permit commercial use. |
| `public-holiday-lookup` | EUR 0.03 | Uses Nager.Date. Its terms (https://nagerholidays.com/legal/termsofservice, read 2026-12-23): "The Web API can be used for private or non-profit projects. For commercial purposes we require active sponsorship." No sponsorship is on record. | A holiday source whose terms permit commercial use. |
| `holiday-calendar` | EUR 0.02 | Uses Nager.Date (same terms). | Same. |
| `business-day-check` | EUR 0.02 | Uses Nager.Date (same terms). | Same. |

Each tool is relisted once its source is replaced; the approval is a pause, not a
retirement.

Where it lands:

- All four are in `DEACTIVATED` (`apps/api/src/capabilities/auto-register.ts`).
- Startup-migration block 0181 records the reasons in the database. It also withholds
  any solution that has one of the four as a step. No solution in the repository's
  catalogue does.
- `vendor-terms.data.json` gains `prohibited` records for ReceitaWS and Nager.Date, and
  `vendor-terms.ts` lists both API hosts as prohibited upstreams.
- `website-to-company` no longer routes `.br` sites to the paused Brazilian lookup.

## The three crypto-data tools

The Strale master session asked whether to pause the three crypto-data tools. Petter
approved it in session on 2026-12-23: **"Pause the three crypto-data tools? - yes, see
if we can find replacements"**. It is the same founder gate (DEC-20260812-A) and the
same never lane item (DEC-20261023-A).

All three read DefiLlama. Its terms (https://defillama.com/terms, effective 24 June
2025, read 2026-12-23) license the service, its public API included, "for personal,
non-commercial purposes" (clause 7), and ask users not to "resell the data or resell
access to the data through your plan without permission" (clause 8). The source's terms
do not cover this use, and no permission is on record.

| Tool | Price | What it returns | Route back |
|---|---|---|---|
| `protocol-tvl-lookup` | EUR 0.02 | A DeFi protocol's total value locked | A source whose terms permit commercial use, or the source's written permission. |
| `protocol-fees-lookup` | EUR 0.02 | A DeFi protocol's fees and revenue | Same. |
| `stablecoin-flow-check` | EUR 0.02 | Stablecoin supply by chain and asset | Same. |

This too is a pause, not a retirement. Replacements are being researched separately.

Where it lands:

- All three are in `DEACTIVATED`. Startup-migration block 0189 records the reasons in the
  database and withholds any solution that has one of the three as a step.
- `web3-protocol-health` (EUR 0.18) goes off sale with them: its three core steps are the
  paused tools, and the domain and certificate checks left are not a protocol report.
- `web3-pre-trade` (EUR 0.12, already off sale since block 0171) loses its protocol step,
  input and claims in the catalogue. Its price is unchanged.
- `GET /v1/web3-assurance/trust-index`, a free public page, read the same source. It
  answers 503 until the source is replaced.
- `vendor-terms.data.json`, `vendor-terms.ts` and `config/vendors.yaml` record the source as
  prohibited for resale, and its health probe is off.

## 2026-12-31: where the screening supplier processes data

The privacy assessments for sanctions, PEP and adverse media said Dilisense was chosen for a
"documented redistribution licence" and processes data in Switzerland. No such licence is on
record, and the supplier states that it processes the data in Germany; the company is Swiss.
Petter saw the old and new text and replied in session on 2026-12-31: **"Correct all of
them"**. That covers the Privacy page's supplier table ("Germany (Swiss company)") and the two
location lines in `docs/dpia/sanctions-and-pep-check.md`.

The section 4 sentence he saw also said Dilisense "names the source of each match". Review found
that this does not hold for PEP matches, so the sentence was cut to the place of processing and
shown to him again: "Dilisense, a Swiss company, processes the data in the EU, in Frankfurt,
Germany." He replied the same night: **"Use the new sentence"**, to the question whether to use
it in both documents and put all the privacy corrections live.
