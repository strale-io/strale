# New tools without a per-tool yes (DEC-20261223-A)

On 2026-12-23 the Strale master session asked Petter: "May I add new tools
within those limits, company data included, without asking you each time?" The
limits it had listed:

- "The source is official or licensed, and its terms clearly allow resale."
- "The price is €0.02–€1.00, with no new fixed cost."
- "Sanctions-type lists, sign-ups and contracts still come to you."

Petter answered in session:

> The price is €0.02–€1.00, with no new fixed cost. - yes except that i dont know why we need the upper limit?
>
> yes, you may add tools within those limits. But we need to make sure then that for every tool that we add, we have checked the terms for that tool, we have relevant testing in place, the website gets updated, and our external communication and tool description get updated as well.

## How we read it

This section is the session's reading, not his words.

**A session may build and list a new tool without asking first when all of
these hold:**

1. **Terms.** Every source the tool calls is official or licensed, and its
   terms, read and recorded with the deciding sentence, allow resale.
2. **Tests.** The tool has its own tests (it works, it finds nothing, the
   source fails), a known answer, and a stated way to monitor it that makes no
   paid call.
3. **Website.** It gets a page and appears in the site's lists.
4. **External text.** Name, description and search terms are written and
   checked, and every published copy is updated or listed as waiting for a
   release.

**Price.** At least €0.02, and above what a call costs us. His question about
the upper limit is read as removing it for tools added this way: €1.00 is no
longer a ceiling for them.

> **Widened 1 January 2027 by DEC-20270101-A**
> ([nine standing permissions](2027-01-01-standing-permissions.md)): known personal-data
> labels and tools that read a page the customer names through the shared safe page
> reader no longer wait for a yes one by one. Free tools, tools that reach a host the customer
> names in another way, and other personal data still do. The lists below are the older
> text.

> **Same-day launch, 2 January 2027 (DEC-20270102-B):** a tool added this way goes on
> sale the day it passes: every scheduled test three times in a row and one real call. It
> is taken off when the same test fails twice in a row. See
> [Run onboarding](../operations/run-onboarding.md#how-a-new-tool-goes-on-sale).

## What stays Petter's

- Changing an existing tool's price to one outside €0.02–€1.00.
- Any new fixed cost.
- Sanctions-type lists, bulk screening data and other builds under
  DEC-20260428-B.
- Sign-ups, accepting terms, and contracts.
- Sources in the "never" lane of DEC-20261023-A.
- Classifying personal data. It stays `approval_required` in
  `docs/company/CHARTER.md`, so a tool that needs a new classification waits for
  his yes.
- Each production run: the approval step in the GitHub `production-onboarding`
  environment is unchanged. He still approves every run.
  **Replaced on 1 January 2027 by DEC-20270101-E:** a setup run for a new tool
  needs no separate approval.

A tool that misses a condition is not covered. It needs his own yes, as before.

Two kinds are outside it by the reading above, and each such tool needs his own
yes: tools that fetch a page or host the caller names (no licence to check), and
free tools (below the €0.02 floor). A tool with no outside source at all, one
that only computes its answer, is inside.

## What it amends

| Decision | Change |
|---|---|
| DEC-20261220-B | "Company data waits for a buyer" no longer holds back a new tool that meets the conditions. The order of work it sets is unchanged. |
| DEC-20261221-B, item 1 | The other held company-data shortlist items may be built as new tools if they meet the conditions. |
| DEC-20260302-A | The €0.02–€1.00 band has no ceiling for new tools added this way. It still applies to existing tools. |
| `docs/company/CHARTER.md` | New capabilities were `approval_required`. They are not when the conditions hold. |

## What checks it

`npm run new-tools:check` runs on every pull request and refuses a new manifest
that misses a condition. The onboarding workflow repeats it before the database
step for tools added after the check landed. `npm run tool:verify-live -- <slug>` checks the public
surfaces after launch. The `onboard-capability` skill says what each needs and
what a person still has to judge:

- whether the quoted sentence means what it is taken to mean;
- whether the tests prove anything;
- whether the source is a sanctions-type list;
- whether the tool reads a page or host the caller names;
- whether it processes personal data, whose classification needs Petter's yes;
- whether it calls a paid vendor the check does not know;
- whether it brings a new fixed cost.

The check prints a line when the manifest says the tool processes personal data
or screens people, and when it has an `upstream_note`.
