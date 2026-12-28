# Terms section 11 and the price-change notice

Date: 2026-12-28

Petter approved both texts in session on 2026-12-28 ("Put both live"), after deciding "skip the
customer email. we can't send email for every little change. we should rather update our terms."

- `apps/web/src/pages/terms.astro`, section 11: changes to liability, governing law or acceptable
  use are still emailed 30 days ahead. Price increases and smaller free allowances are posted on
  strale.io/pricing with their start date before they start, and are not emailed. The Terms date
  and `tos_version_current` are now 2026-12-28.
- `apps/web/src/content/price-changes.ts` holds the notice, shown on /pricing at `#price-changes`.
  Its first entry is the change on 1 January 2027.

**From now on:** a price increase, or a smaller free allowance, needs a row in that file, live on
the page before the change starts. `AGENTS.md` says so in its reading map.

Not changed: the 30-day email promises in the Privacy page (new sub-processors, policy changes).

Known limit: customers who signed up before 2026-12-28 accepted the earlier wording, which promised
30 days' notice by email of price changes. Petter was told this before he kept 1 January.

After the deploy: check strale.io/terms (section 11, date) and strale.io/pricing#price-changes.

Open: section 2 says material changes to a tool, removals included, "are communicated under Section 11",
and section 11 no longer describes a notice for that. New wording is Petter's.
