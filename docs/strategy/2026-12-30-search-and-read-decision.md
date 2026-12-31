# `search-and-read` may read public pages that a search picked (DEC-20261230-A)

Petter, 2026-12-30, about 22:13 Stockholm time: **"Sell search-and-read"**.

The question named three parts, and the answer covers all of them:

1. The tool is sold at €0.15 per call.
2. It may read public pages that the customer's search picked. This is new under
   the data-access rule, so it is recorded here as an exception.
3. It carries the personal-data label.

The answer is noted in
`handoff/_general/from-code/2026-12-30-strale-master-takeover-next-account.md`.

## What it amends

| DEC-20261023-A allows, with checks | What this tool does |
|---|---|
| "customer-directed single public fetch that stops at blocks with an honest user agent" | The customer names a search, not the page, and up to 5 pages are read |
| "per-call reads of public, non-personal sources whose terms permit it" | The pages are not known beforehand, so their terms were not checked, and an ordinary page can name people |

DEC-20261023-A stays active and its text is not changed. This decision allows
the difference for `search-and-read` alone, within the limits below. Nothing in
the rule's "never" lane is allowed by it: no logins, no getting around blocks,
no people data harvested for resale, no media as content.

It is not a precedent. Another tool that reads pages its caller did not name
needs its own yes from Petter, and so does a change that loosens a limit here.

## The limits

- One Google search. Its results, at most 10, are opened in order until the 1 to
  5 pages asked for (3 by default) have been read.
- Only public pages, without a login. robots.txt is followed at every hop, with
  an honest user agent.
- At most 3 pages of one site and one request at a time to it. A site is a
  registrable domain with all its subdomains; customers of a hosting service,
  such as `someone.github.io`, are sites of their own. Up to 5 different sites
  are asked at the same time.
- After a refusal, an anti-bot page or no answer in time, no further page of
  that site is requested.
- At most 3 redirects per result, 2 MiB per page and 6 MiB of pages per search.
  A page that would pass the 6 MiB has been downloaded, but is not read or
  returned. Up to 10,000 characters of text come back per page.
- Not opened, when a list or the address shows what they are: news, magazines,
  social networks, people search, known company databases, and archive, cache
  and translated copies.
- Not returned: pages that mark themselves as news or a profile, that ask not to
  be copied, or that the tool recognises as behind a login or paywall.
- The lists are not complete. A site of those kinds that is not on them, and
  does not mark its pages, is read.

## Personal data

`processes_personal_data: true`, with the categories name, email, phone, address
and professional. Page text, a title or an excerpt can name people and hold
their contact details, and a caller can search for a person's name.

## Where it lands

- `manifests/search-and-read.yaml`: price, label, and the terms check recorded
  with a pointer to this decision.
- `APPROVED_CALLER_PAGE_TOOLS` in `apps/api/src/lib/vendor-terms.ts`. The search
  itself rests on the written permission recorded for the search vendor in
  `apps/api/src/lib/vendor-terms.data.json`; this decision does not replace it.
- `apps/api/src/lib/data-access-manifests.test.ts` names this tool as the only
  one on that list whose pages the caller does not name.
