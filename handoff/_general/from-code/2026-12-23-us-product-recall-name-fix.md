Intent: stop the live tool `us-product-recall-search` (€0.05) from selling "no recalls" for companies that have them.

# US product recall search: company names

**The fault.** `manufacturer` was sent as typed to one CPSC field. That field is empty in 4,720 of the register's 10,144
recalls (2026-12-23) and holds short names, and the CPSC compares letters, not company names. So a legal name found
nothing, and that empty answer was charged.

Live, 2026-12-23. "Shop only" means the recall names the company only in its sales information.

| Name sent | Before | Now | Now, shop only |
|---|---|---|---|
| IKEA North America Services, LLC | 0 | 59 | 0 |
| Fisher-Price, Inc. | 0 | 57 | 0 |
| Peloton Interactive, Inc. | 0 | 5 | 0 |
| Walmart Inc. | 0 | 158 | 563 |
| Target Corporation | 0 | 146 | 344 |
| LG Electronics USA, Inc. | 0 | 24 | 0 |
| Husqvarna Group | 0 | 30 | 7 |
| Black and Decker (U.S.) Inc. | 2 | 48 | 3 |
| Polaris Industries Inc. | 85 | 137 | 1 |
| 3M Company | 1 | 10 | 0 |
| Invented name | 0 | 0 | 0 |

**What changed.**
- A company is looked for in the title and as manufacturer, importer, distributor and seller, all five or no answer.
- It is searched without its legal form, plus a shorter name where that says something. The answer lists the names
  searched, and each recall says which name was found and where.
- The CPSC reports its own errors as a normal reply holding one false recall. That was sold as "1 recall"; it now fails
  unbilled. An empty answer is given only after a known recall (24065) has come back.
- `total_matches` and `truncated` say when more than the 25 listed were found. Newest come first.
- An impossible date, a reversed date range and a name without Latin letters are refused, unbilled.

**What it still misses.** Another brand or parent (TJX for T.J. Maxx), a renamed company, a word written joined in one
place and apart in the other ("Fourstar", "Four Star"), and a company sent as `query`, which searches titles only. The
answer says so each time.

**Changed for callers.** `result_count` is still the number listed. New fields: `total_matches`, `truncated`, `notes`,
`query.company_searched`, and per recall `importers`, `distributors`, `company_match`. The order is now newest first, with
shop-only recalls last. Price, listing and public description are unchanged.

**Proof.** The new tests fail on the old code (47 of 72, `archive/receipts/2026-12-23-test-run-us-product-recall-name-fix-before.json`)
and pass now (173 of 173 with the three neighbouring files, `archive/receipts/2026-12-23-test-run-us-product-recall-name-fix.json`).

**Deploy.** Code and manifest text only: live on merge, no migration. The stored known-answer check gains one line that
reaches production with the next backfill of this tool; nothing depends on it.

**Open.**
- Past paid calls with a `manufacturer` may have received a false zero. Whether any customer is owed a refund needs a look
  at production, which this session did not take.
- The health check searches the title word "recall" and downloads about 25 MB each time. A smaller input needs a backfill.
- `fda-safety-search` (not on sale) has the same kind of fault and is next.
