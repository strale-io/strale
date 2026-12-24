Intent: stop the live tool `us-product-recall-search` (€0.05) from selling "no recalls" for companies that have them.

# US product recall search: company names

**The fault.** `manufacturer` was sent as typed to one CPSC field. That field is empty in 4,720 of the register's 10,144
recalls (2026-12-23), and the CPSC compares letters, not company names. So a legal name found nothing, and that empty
answer was charged.

**The fix.** The tool reads the whole CPSC register (28 MB, 6 MB on the wire) into one copy and searches it here. One
remote search per spelling and field was too slow (2 to 25 seconds each) and still missed names. Each recall found says
how sure the match is, and each kind is counted apart:

| Name sent | On sale now | Names the company | Longer or shorter name | Words in the title | Sales text |
|---|---|---|---|---|---|
| IKEA North America Services, LLC | 0 | 20 | 39 | 0 | 0 |
| Fisher-Price, Inc. | 0 | 57 | 0 | 0 | 0 |
| Peloton Interactive, Inc. | 0 | 5 | 0 | 0 | 0 |
| Walmart Inc. | 0 | 104 | 23 | 31 | 563 |
| Target Corporation | 0 | 135 | 6 | 5 | 344 |
| LG Electronics USA, Inc. | 0 | 4 | 37 | 0 | 0 |
| Husqvarna Group | 0 | 0 | 24 | 5 | 7 |
| Black and Decker (U.S.) Inc. | 2 | 35 | 2 | 11 | 3 |
| Polaris Industries Inc. | 85 | 120 | 12 | 3 | 3 |
| 3M Company | 1 | 10 | 0 | 0 | 0 |
| Carrier Corporation | 3 | 11 | 4 | 58 | 4 |

Recalls that name the company come first. Carrier's 58 title matches are mostly baby carriers, and are labelled as words
in the title. A shorter name ("Polaris") is searched only where the register itself has a company by that name, not by a
word list. A town ("Medina") is not a company, and a bare legal form ("Inc.") is refused, unbilled.

**The copy.**
- One per process, read on the first call or health check, not at boot. Calls that arrive together share one reading.
- Refreshed after 12 hours in use. If a refresh fails, that is logged and the copy stays until it is 48 hours old; then
  the call fails, unbilled. The health check uses the same copy, so it does not download the register each time.
- A caller waits at most 11 seconds for a first copy, then gets "send the call again in a minute", unbilled.
- A copy is refused if it is short (under 10,000 recalls, or 50 fewer than before), over 45 days without a new entry, or
  lacks names or dates, or holds one of the CPSC's error records. No check hangs on one recall number.
- Every answer states when the copy was read.
- Measured against the live source on 24 December: first call 1.6 to 3.4 seconds; about 6 when the CPSC had not answered
  lately. It adds about 35 MB of memory (up to 190 MB more while reading), and the longest pause for other calls
  was 183 ms.

**What it still misses.** Another brand or parent (TJX for T.J. Maxx), a renamed company, and a company sent as `query`,
which searches titles only. The answer says so each time.

**Changed for callers.** `result_count` is still the number listed. New: `total_matches`, `truncated`,
`matches_by_kind`, `notes`, `register`, `query.company_searched`, and per recall `importers`, `distributors`,
`company_match`. Price, listing and public description are unchanged.

**Proof.** 444 of 444 tests pass in the six files concerned (archive/receipts/2026-12-24-test-run-us-product-recall-register.json). They run on the whole real register: each of its
10,298 listed company names finds its own recall, except "Limited", which is refused. The first version of the tests
failed on the old code (archive/receipts/2026-12-23-test-run-us-product-recall-name-fix-before.json).

**Deploy.** Live on merge. Startup block 0195 (ledger M135) changes the tool's stored freshness from "Real-time" to
reference data, once, because the manifest cannot change a stored value.

**Open.**
- Past paid calls with a `manufacturer` may have received a false zero. Whether a customer is owed a refund needs a look
  at production, which this session did not take.
- This PR and #1276 both take the raw-read total from 206 to 205. Whichever lands second must set 204.
- `fda-safety-search` (not on sale) has the same kind of fault and is next.
