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
