---
doc_type: research
type: product
topic: unsold-tools
question: Which finished tools in the repository are not on sale, why not, and which of them may and should go on sale now?
date: 2026-12-23
status: current
decisions:
  - DEC-20261223-A
  - DEC-20261023-A
  - DEC-20260428-B
sources:
  - https://api.strale.io/v1/capabilities
  - https://open.fda.gov/terms/
  - https://help.openalex.org/access/pricing/
  - https://help.openalex.org/api/authentication/
  - https://ec.europa.eu/eurostat/help/copyright-notice
  - https://www.gleif.org/en/meta/lei-data-terms-of-use
  - https://serper.dev/terms
  - https://docs.npmjs.com/policies/open-source-terms/
  - https://policies.python.org/pypi.org/Terms-of-Service/
  - https://info.arxiv.org/help/api/tou.html
  - https://www.thegazette.co.uk/data/terms-and-conditions
  - apps/api/src/lib/vendor-terms.data.json
  - apps/api/src/lib/capability-promotion.ts
  - apps/api/src/capabilities/auto-register.ts
---

# Finished tools that are not on sale

On 2026-12-23 the repository held 362 tool manifests and the public catalogue 291 tools.
This file goes through the difference. Six tools have clear terms: four of them can
go on sale, and two wait for an answer about personal data. Two others should be retired as
duplicates, four are held back by their source's terms, and the rest need a decision.

## Ready to launch

`google-news-search` and `entity-resolve` are **waiting for the founder's yes** on a
personal-data classification (see below). `google-news-search` also waits for the founder's answer
on whether headlines, snippets and links may be sold (DEC-20261023-A). The other four are ready.

The change that adds this file fixes what kept these six back. Each has terms read at the
source today, or for Serper an archived written reply (`vendor-terms.data.json`), tests for a
good answer, no match and a source failure, a known answer checked by value, search words, and
a line in `docs/release/pending-tool-releases.yaml`.

| Tool | Price | Our cost per answer | Why it was not on sale | What was fixed | How it goes on sale |
|---|---|---|---|---|---|
| `fda-safety-search` | €0.05 | none | Onboarded on 2026-09-06 but never listed: no terms record, and it is tested too rarely to list itself (see below) | Terms record; known answer is now one 2023 recall, matched by number and date; failure tests | Backfill, then a **listing block** |
| `citation-graph` | €0.03 | none (free daily budget) | Same as above | Terms record; author names removed; daily limit corrected; an answer with every citation list missing now fails instead of being charged | Backfill, then a **listing block** |
| `google-news-search` | €0.10 | under €0.01 | In the database since August but never listed: a paid source is not tested on a schedule, so it cannot list itself. It had no test file of its own | Own tests; cost recorded; known answer stricter; image links dropped; an empty search fails uncharged | The founder's two answers, a backfill, then a **listing block** |
| `eurostat-data` | €0.03 | none | Onboarded on 2026-10-30, but its stored test inputs had gone stale, which #1157 repaired | Terms re-read; known answer pinned to a closed period | **Automatic**, perhaps around 25–28 December and without this change; a backfill brings the stricter known answer |
| `entity-resolve` | €0.15 | none | Onboarded on 2026-10-30, same stale inputs | VAT route removed, so GLEIF is the only source; known answer by value and enforced; an identifier that names no single company fails uncharged | **Held.** The founder's yes, the hold's entry removed, a backfill, then `is_active` set back |
| `secure-random` | €0.02 | none (computed here) | Never onboarded | Known answer with only one correct result; tagged tests | Onboarding, then **automatic** after a green week |

None of the six repeats a tool on sale. The nearest neighbours: `us-product-recall-search`
covers consumer products, not FDA products; `paper-details` and `academic-paper-search` do not
follow citations; `company-news` covers companies only; `nordic-statistics` and
`nl-housing-stats` use other statistics offices; `lei-lookup` starts from a name or LEI, while
`entity-resolve` starts from an ISIN, BIC or registry number.

### Which tools can list themselves

The automatic listing job (`capability-promotion.ts`) wants at least 40 test results over five
days within one week. A tool in cost class `free_quota` is tested at most once a day per
suite. With the usual five suites that gives about 35 results, so such a tool is unlikely to
list itself however healthy it is; one with more suites could. A paid tool is never tested on
a schedule at all. Plan a listing block in the startup migrations for both kinds. The job also
acts only when `CAPABILITY_PROMOTION_ENFORCE` is on in production, which was not checked here.

**Two of the six already have production rows and are `free_unlimited`: `eurostat-data` and
`entity-resolve`.** Since #1157 their stored suites can turn green, so the job may list them by
itself around 25–28 December, whether or not this change is merged.

- `eurostat-data` may list itself. Nothing stands in the way.
- `entity-resolve` must not, so it is now in the `DEACTIVATED` list in `auto-register.ts`. Every
  start sets its `is_active` to false, and the listing job only considers active tools. The
  hold therefore works from the deploy that carries it.

### Waiting for the founder: personal data

Two of the six said they handle no personal data, which was wrong. Both now declare it, as a
plain lookup (`data_lookup`). That is a proposal, not an approved classification.

| Tool | What can appear | Declared |
|---|---|---|
| `google-news-search` | People named in headlines and snippets | name |
| `entity-resolve` | Name and address of sole traders in the GLEIF register | name, address |

The same gap exists in tools already on sale, which this change leaves alone. Certain:
`company-news` (headlines) and `lei-lookup` (the same GLEIF records). Likely, from their
descriptions and not checked output by output: `google-search`, `serp-analyze`,
`brand-mention-search`, `gleif-l2-ubo-lookup`, `gleif-l2-children-lookup`, `vat-validate`,
`food-safety-rating-uk`, `npm-package-info`, `pypi-package-info`.

Listing blocks needed, in this order: `fda-safety-search`, `citation-graph`,
`google-news-search`. Each comes after a successful backfill run, because a changed known answer
reaches the database only through one.

### Limits to know about

- **`citation-graph`**: OpenAlex gives callers without a key $0.10 a day for each network
  address. A call here costs about $0.0002 of that, so roughly 500 calls a day.
  `academic-paper-search` spends the same budget at $0.001 a search. A free account raises it
  to $1 a day, but opening one means accepting terms.
- **`fda-safety-search`**: 1,000 calls a day without a key.
- **`entity-resolve`** no longer accepts VAT numbers. It refuses them before any lookup and
  says which identifiers to send instead.
- **Charging:** an empty news search, an identifier that names no single company, and an empty
  list to shuffle or pick from all fail without a charge. "No matching recall" is a real answer
  and is charged; a failed or unreadable FDA reply is an error, never "0 recalls".

## Retire: a tool on sale already does the job

| Tool | Price | Use instead | Why |
|---|---|---|---|
| `serp-related-questions` | €0.10 | `serp-analyze` | That tool already returns the related questions and related searches, with the full result page. In the database since August, never listed. |
| `arxiv-search` | €0.02 | `academic-paper-search` | Covers arXiv papers too. arXiv allows one request every three seconds, which gave repeated refusals in testing. |

## Held back by the source's terms

Unclear counts as no.

| Tool | Price | Finding |
|---|---|---|
| `cert-transparency-search` | €0.05 | No statement on resale was found for either certificate source (crt.sh, Cert Spotter). A written answer from the operator would settle it. |
| `contract-verify-check` | €0.02 | No terms for the data were found at Sourcify. Same remedy. |
| `company-fundamentals` | €0.10 | The terms at sec.gov could not be read today: automated reading was refused, and we stopped there. A person can read them in a browser. |
| `uk-gazette-notice-search` | €0.05 | The Gazette's open licence leaves out personal data, which many notices contain. Its answers also have an open correctness fix. |

## Waiting for the founder's decision

| Tool | Price | The question |
|---|---|---|
| `package-docs` | €0.05 | Never onboarded. It returns README texts from npm and PyPI. Those belong to each package's authors, under each package's own licence, and the registries' terms do not pass on a right to resell. It also returns author and maintainer names while its manifest says it handles no personal data. Suggested: return the README only for packages under a short list of permissive licences, and drop the names. Do not onboard it before that: as a `free_unlimited` tool it could list itself. |
| `company-status-check` | €0.08 | Whether a combined "is this company alive" answer is a compliance data service under DEC-20260428-B. It also draws on several registries, each with its own terms. |
| `invoice-counterparty-check` | €0.75 | Includes sanctions screening, which stays with the founder, and a VAT check whose source terms need their own reading. |
| `us-ein-match` | €0.75 | Needs a supplier subscription, a new recurring cost. |
| `email-pattern-discover` | €0.05 | Returns data about people. |
| `uk-cop-check` | €0.25 | Switched off automatically on 2026-11-28 after the supplier refused calls. Returns data about people. |
| `container-track` | €0.05 | The carriers' terms have not been cleared. |
| `youtube-summarize` | €0.20 | The platform's terms on automated access. |
| Dutch, Italian and Portuguese company data | €0.16, €0.12, €0.06 | Built on one registry supplier; wait for its licence addendum. |
| Bulgarian, Cypriot, Hungarian, Luxembourgish, Maltese and Romanian company data | €0.16 each | Same supplier, same condition. Never onboarded. |

## Left alone

- **Paused or in work elsewhere:** `brazilian-company-data`, `danish-company-data`,
  `public-holiday-lookup`, `holiday-calendar`, `business-day-check`, `protocol-fees-lookup`,
  `protocol-tvl-lookup`, `stablecoin-flow-check`, `keyword-rank-batch`, `us-carrier-check`,
  `uk-planning-constraints-check`, the US medical device and vehicle recall tools,
  `stock-quote`, `ticker-lookup` and `ai-act-assess`.
- **Taken off sale on purpose:** the tools in the `DEACTIVATED` list in `auto-register.ts`, where
  the reason for each is written down. Reopening one was not part of this work.

## What was not verified

- No tool was onboarded and no paid call was made. The state of the production database comes
  from the public catalogue and earlier handoff notes, not from a query.
- The known answers for `fda-safety-search`, `citation-graph`, `eurostat-data` and
  `entity-resolve` were compared with the live sources on 2026-12-23. The one for
  `google-news-search` was not, because a call costs money.
