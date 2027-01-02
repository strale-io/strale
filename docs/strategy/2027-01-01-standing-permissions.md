# Nine standing permissions for Strale's agents (DEC-20270101-A)

On 1 January 2027 the Strale master session showed Petter a page with nine
permissions, the limits on each, the stop rules and what stays Petter's, and asked:
"Do you say yes to all nine permissions on the page?" Petter answered in session,
about 17:40 Stockholm time:

> I say yes to all nine.

The same message had comments on other subjects. None of them changed the nine.
The sections down to "What stays Petter's" are the page's own wording, with two
differences: "you" is written as "Petter", and number 7 leaves out its figures because
this repository is public. They hold until Petter withdraws them. What the page does not name follows the older rules.

## The nine

1. **Put finished changes live.** Any change to Strale goes live once the tests
   pass and an independent reviewer has approved that exact version. Changes that
   touch money, privacy or security get a stricter review.
2. **Add, improve, pause and remove tools.** Any number. The source must clearly
   allow it, the tool must pass real tests, and the price must be higher than our
   cost. No new fixed costs. This includes tools that read a page the customer
   names, as long as they use our shared safe page reader. If a source's terms say
   nothing and the data is public and not about people, Petter gets 72 hours to
   object. If the terms forbid it, we never do it.
3. **Label personal data.** Agents may put our personal-data label on tools that
   return company officers, public register entries, contact details a business
   publishes, or details the customer sends in. Anything else about people goes to
   Petter.
4. **Publish pages, guides and listings.** On our own site, and on platforms where
   we already have an account or listing. Every fact needs a source and a date. No
   invented customers, quotes or numbers. A new platform gives Petter 72 hours to
   object. Nothing is posted as Petter personally.
5. **Correct what we say about ourselves.** Agents may correct a mistake, add a
   limit or make a promise smaller. On privacy, security, method and compliance
   pages Petter sees the old and new text and has 72 hours to object. A stronger
   promise always needs Petter's yes.
6. **Set prices.** €0.02 to €1.00 a call for existing tools. Bundles, reports and
   files up to €49. Monthly plans from €9 to €499. Always above our cost. Increases
   are announced on the pricing page 14 days ahead, and never apply to past calls.
7. **Reward partners and people who bring buyers.** A share of what the buyer
   uses, for a limited time, within the limits on the page Petter approved and only
   while we keep the margin it sets. The limits are kept on the private bus (search for
   `DEC-20270101-A number 7`), not here. A session that cannot read them asks Petter
   first. No exclusive deals and nothing to sign. Petter sends the mail.
8. **Update our published packages.** New versions of packages we already publish,
   after two reviews and an install test. Where a platform asks Petter to approve
   the release, that tap is still Petter's.
9. **Run trials and experiments.** Free trials and tests, up to €10 a week in total
   and inside the €50 a week already approved. Each has an end date and a reason to
   stop.

## When agents must stop

- One wrong charge, one leaked secret or one exposed personal detail stops all new
  work in that area until it is fixed and Petter has been told.
- A complaint from someone who owns the data pauses the tool the same day, even if
  it earns money.
- A release that goes wrong is taken back, and that kind of change waits until we
  know why.
- Petter writes "stop" and the area, for example "stop prices". Agents finish
  nothing more there until Petter says go.

## What stays Petter's

- Signatures, new accounts, accepting terms, and identity checks
- Any new fixed cost, and anything above €50 a week
- Mail in Petter's name
- Our Terms and our Privacy page, except corrections under number 5
- Using customer data for anything new
- New sanctions, ownership and bad-press services (DEC-20260428-B)
- Stronger promises about compliance, and anything where the law is unclear
- Ending something that earns money for good
- This page. Agents can never widen it themselves

## How we work with it

This section is the session's reading, not Petter's words.

- **Changed by Petter on 2 January 2027** (DEC-20270102-N): a new free platform (number 4) and a
  source whose terms say nothing (number 2) no longer wait 72 hours. Agents go ahead and tell
  Petter the same day. They still stop at terms to accept, accounts, payments and sources that
  forbid resale. The 72 hours in number 5 stay.
- **A notice** ("72 hours to object") is a message to Petter in chat and a line under
  `## NOTICES` at the end of `docs/company/DECISION-QUEUE.md`, starting `**N-<number>**`
  (not `DQ-`, which the digest reads as a queue entry). Both hold the old and new text, or the source's terms, or the platform and what we will post there, and
  the time it ends in Stockholm time. The clock starts when both exist. An objection
  or a question that is still open stops it. No other silence counts as a yes.
- **Risky changes go one at a time.** Review today uses one company's model. So a
  change that touches money, privacy or security goes live alone and is checked in
  production before the next one.
- **The safe page reader** is `apps/api/src/capabilities/lib/web-provider.ts` and
  `apps/api/src/lib/safe-fetch.ts`. A tool that connects to a host the customer names in
  another way is not covered by number 2.
- **Social posts** are not named in number 4, so they stay Petter's.
- **Every day** Petter gets a short list of what went live.
- **Look again on 1 April 2027.**

## Asked separately

The page listed these as questions of their own, so this yes does not cover them:
speech to text, prepaid balances for wallets, a larger AI budget, database
recovery, a lawyer, and new text for the Terms and the Privacy page.

## What it replaces

Only where one of the nine covers the exact act, it replaces:

- in `docs/company/CHARTER.md`, that part of the list "What still needs Petter" and
  of the rule that compliance texts are Petter's "in both directions";
- in `docs/strategy/2026-12-23-new-tools-standing-approval.md`, the yes one by one for
  known personal-data labels and for tools that read a page the customer names. Free
  tools still need it. It also replaces the condition that a source's terms allow resale,
  but only for a public source that is not about people, whose terms say nothing, and
  without a wait since DEC-20270102-N. The other conditions for a new tool still hold;
- in `docs/strategy/2026-12-19-growth-decisions.md`, "Not doing": content marketing;
- the older price rule: bundles above €1.00 and monthly plans.

Everything else in those texts still binds. An item that was already in
`docs/company/DECISION-QUEUE.md` on 1 January 2027 stays there until Petter answers it.

DEC-20261023-A (data access) stays, with one limited exception: a public source that
is not about people, and whose terms say nothing, may be used (the 72-hour notice ended with
DEC-20270102-N).
Since 2 January 2027 the same holds for an official register that names people
(DEC-20270102-D). Its "never" lane is unchanged, and a page that a search picked still needs its own yes
(DEC-20261230-A).

Unchanged: DEC-20261221-A (mail is drafted, never sent); DEC-20260428-B; DEC-20261027-B,
with its 90 days without OEM or partner agreements; the limits on selling to
compliance teams; and Petter's approval of each `production-onboarding` run.

**Later the same day, DEC-20270101-E:** setup runs for new tools need no separate
approval. The other limits above still hold.
