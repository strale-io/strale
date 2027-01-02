# Source rules: what we may sell, and from whom

One page for the question "may we sell data from this source?". It gathers what Petter has
decided and decides nothing itself: the decisions named here win if a word differs. Read it
before you add a source, judge a source's terms, or ask Petter about either.

**How to lean** (the session's reading): towards yes. Silence in the terms is not a no, and a
question the table answers does not go to Petter. It never overrides a row that says ask or never.

## The table

Record the deciding sentence, its link and the date read in `apps/api/src/lib/vendor-terms.data.json`
before launch.

| What the source's terms say | What we do | Decision |
|---|---|---|
| They allow automated reading, commercial use and passing the answer on (in the site's terms, or in the licence or API terms that cover the data) | Sell it, if nothing under "Still Petter's" or "Never" applies | DEC-20261023-A, DEC-20261223-A, DEC-20270101-A (2) |
| They say nothing, and the data is public and not about people | Sell it, and tell Petter the same day (`told_petter_on` in the record) | DEC-20270102-N |
| They say nothing, and the data comes from an official register that names people | The same: sell it, and tell Petter the same day | DEC-20270102-D, DEC-20270102-N |
| They say nothing, and the data is about people in any other way | Ask Petter | DEC-20270101-A (2, 3) |
| They forbid any of it | Never, unless the source gives written permission. Sessions draft that request; Petter sends it | DEC-20261023-A, DEC-20270101-A (2) |
| They can be read both ways; or they say nothing, and our register already has the source with another verdict | Quote the lines to Petter, with a recommendation | `AGENTS.md` rule 2 |

**"They say nothing"** is written down only after reading the terms of service, the developer
terms and the licence. If a page needs JavaScript, open it in a browser. If it refused us (401, 403, 429
or a challenge), don't go round it: record it as unread and ask Petter.

**Always:** name the source, use an honest user agent, follow robots.txt and stop at a block. From
a website we read one answer per call, never in bulk. A file the source publishes for download
under an open licence may be fetched whole.

**A complaint from a data or site owner:** the same day, pause the tool, even if it earns money,
and tell Petter.

**Petter objects to a source we told them about:** the same day, pause its tools and change `resale`
in its record. A line in the decision queue alone stops nothing.

## Still Petter's, whatever the terms say

- New sanctions, PEP, ownership and adverse-media services, and other builds under DEC-20260428-B.
- Labels for personal data beyond company officers, public register entries, contact details a
  business publishes, and details the customer sends in (DEC-20270101-A (3)).
- Free tools, new fixed costs, accounts, accepting terms, contracts, and contact with a vendor.

## Special cases

- **Public posts on open networks** (DEC-20270101-D): per call, for a named organisation, story
  or topic. No storage, no search by a private person's name, no profiles, deletions honoured. A
  network is used only when all three checks in the full rule are shown and recorded, and a new
  tool's label for post authors needs Petter's yes. Hacker News is off: its
  owner's terms forbid commercial use (DEC-20270102-G), until Y Combinator says yes in writing.
- **Court and registry data that names people:** returned as published, for that one request,
  where the terms permit it (DEC-20261023-A).
- **A page the customer names:** through our safe page reader, which stops at blocks. The customer
  chose the page, so our blocklist (`apps/api/src/lib/tos-blocklist.ts`) is the only terms check. A tool that reaches a host the customer
  names in another way needs Petter's yes (DEC-20270101-A (2)).
- **Pages a search picked:** only `search-and-read` (DEC-20261230-A).
- **Data bought from a vendor** (DEC-20261023-A): the vendor's terms permit resale, its method uses
  no login or account, and no court has found against it for getting around blocks on that data and no
  order stops it. If a vendor is sued, review it within 14 days and have a replacement or a switch-off
  ready (DEC-20270102-Q). Record the vendor and method in every answer. This does not open the
  platforms below.
- **Media** (DEC-20270102-Q): we may transcribe, translate or summarise a file the customer
  supplies and confirms they may use, and give facts, links and embed details about media. Openly
  licensed media may be returned with its licence, author and source link. We never download from a
  platform that forbids it.

- **Settled one by one** (DEC-20270102-D): findthatcharity.uk, SpamCop, OpenCNPJ and the domain
  registries whose terms don't mention resale may be used. Registries that forbid it (.uk, .no,
  .fr, .br, .biz) are off until the registry says yes in writing (DEC-20270102-H).
  How a yes like this is recorded: the source's record keeps `resale: "unverified"` and names the
  decision in `accepted_in`. That field is what lets its tools be listed. `npm run vendor-terms:check`
  refuses it unless the decision is active, is Petter's, accepts selling, and names the tool or the
  question about it.

## Never (DEC-20261023-A)

- Logins or fake accounts. Getting around blocks.
- Collecting data about people to resell (compliance screening excepted).
- Platforms that forbid automated reading and enforce it, such as LinkedIn, Facebook, Instagram, X
  and Reddit, also when a vendor collected the data. Two exceptions: the platform's own licensed
  API, which is Petter's decision, and search results bought from a search vendor. We never read
  Google's result pages ourselves.
- Company databases such as allabolag and northdata, even one lookup at a time.
- Resale against a vendor's terms. Others' copyrighted media collected by us and sold as content.

## When something new is decided

The session that hears it writes it down the same day (a working rule, so that it is not lost: a
new session cannot read old chats):

1. Record Petter's exact words and the time in `docs/decisions/ACTIVE.md`. If it replaces an older
   decision, follow the Contradiction Protocol in `NOTION_AND_SESSION_CLOSE.md`.
2. Change this page in the same pull request.
3. An idea we looked at and dropped gets a line in `docs/company/IDEAS.md` with the reason. Look
   there before you research a source again.

Full text: `docs/strategy/2026-10-23-data-access-risk-rule-proposal.md` and
`docs/strategy/2027-01-01-standing-permissions.md`. New sources taken into use are told to Petter in
the same day's list of what went live.
