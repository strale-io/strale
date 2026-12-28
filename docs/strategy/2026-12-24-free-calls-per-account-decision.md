# 300 free calls a month per account (DEC-20261224-A)

Petter, 2026-12-24: **"build the limit of 300 free calls a month per account,
to start asap"**

He was answering a proposal with these rules, so they are the decision:

- An account gets 300 free calls per calendar month (UTC), shared by all free
  tools. After that a call costs the tool's normal list price.
- A call is never charged above the maximum the caller set. If
  `max_price_cents` is lower than the price, or the wallet is empty, the call
  is refused without charge.
- A failed call does not count.
- Each answer shows how many free calls are left.
- Callers without a key are unchanged: 300 calls a month per IP address, then
  refused. x402 is unchanged.
- It starts on 1 January 2027 (00:00 UTC) for every account. Until then no
  account's calls to free tools are counted or charged, and counting starts at
  zero. The proposal said "when it is live"; Petter's start date of 2026-12-28
  replaces that (see "Start date").
- The pricing page changes in the same release.

## What it amends

**DEC-20261223-B, in one point.** That decision says API-key calls to
`dns-lookup` stay free. They are now free within the account's monthly
allowance and cost the list price after it, like every other free tool. The
rest stands: what counts as an answer, what is refused unbilled, and the bundle
rule. An unbilled lookup does not use a free call either.

**DEC-20261219-A, in its reason for showing 0.** The connector's search showed
free tools as 0 "since they are never debited". That no longer holds, so
`strale_search` shows their list price with `is_free_tier: true` and a note on
the allowance. The decision's purpose is unchanged: a person sees the price
before approving a run that can debit them.

Nothing here rewrites either decision's text.

## How it works

| Question | Answer |
|---|---|
| When is a free call used? | It is reserved before the tool runs and returned, to the month it was taken from, when the call fails or its result is not billable. |
| What happens after the last one? | The call takes the ordinary paid path: wallet lock, spending caps, idempotency, refund, receipt and audit record are the same as for any paid tool. |
| Retry with the same `Idempotency-Key` | Returns the recorded answer. It uses no free call and is not charged again. |
| Bundles | The price is unchanged, and the steps use no free calls. |
| Batches and monitors | Unchanged: free tools are refused there. |
| MCP | A call that does not set its own maximum can use free calls but is never charged for a free tool. The refusal names the price and what to send. This covers `/mcp`, `/mcp/connector`, A2A, and the npm package from its next release. |
| A process that stops mid-call | Its free call comes back after 15 minutes, when the allowance next looks full. |

The number is `STATIC_FACTS.free_tier_monthly_limit`, the same fact that sets
the limit without a key. The code is `apps/api/src/lib/account-free-calls.ts`.

**Switch.** `STRALE_ACCOUNT_FREE_CALL_LIMIT=off` in Railway (`false` and `0`
count as off too, in any case) makes free tools
free for every account again, without a release. Unset means the limit is on.
While it is off, the API's answers and its own descriptions (OpenAPI, llms.txt,
SKILL.md, the agent and MCP cards, the hosted MCP server) name no account limit.
The website and the published packages keep their text until their next release.

## Start date

Decided by Petter on 2026-12-28, as quoted by the coordinating session:

- **"implement it from 1st jan. no need for the 30 days notice this time."**
- He was then told that section 11 of our Terms promises 30 days' notice of
  material changes, pricing included. He answered **"Keep 1 January"**.
- On an email to customers: **"skip the customer email. we can't send email for
  every little change. we should rather update our terms."**
- He then approved new wording for section 11 and a price-change notice on the
  pricing page: **"Put both live"**. Both come in a separate change, to be live
  before 1 January. This change does not edit the Terms.

Existing customers signed up under the earlier wording of section 11, which
says that such changes are "communicated by email at least 30 days before they
take effect". This start gives them less than 30 days, and no email.

`LIMIT_LIVE_AT` and `EARLIER_ACCOUNTS_LIMITED_FROM` in
`apps/api/src/lib/free-calls-start.ts` hold the start for new accounts and for
those created before it. They are equal, so there is one start. A later second
date moves the existing accounts alone.
