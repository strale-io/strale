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
| IKEA North America Services, LLC | 0 | 18 | 41 | 0 | 0 |
| Fisher-Price, Inc. | 0 | 57 | 0 | 0 | 0 |
| Peloton Interactive, Inc. | 0 | 5 | 0 | 0 | 0 |
| Walmart Inc. | 0 | 104 | 23 | 31 | 563 |
| Target Corporation | 0 | 135 | 6 | 5 | 344 |
| LG Electronics USA, Inc. | 0 | 4 | 37 | 0 | 0 |
| Husqvarna Group | 0 | 0 | 25 | 5 | 7 |
| Black and Decker (U.S.) Inc. | 2 | 35 | 2 | 11 | 3 |
| Polaris Industries Inc. | 85 | 120 | 15 | 2 | 1 |
| 3M Company | 1 | 10 | 0 | 0 | 0 |
| Carrier Corporation | 3 | 11 | 5 | 57 | 4 |
| Sloan Valve Company | 4 | 0 | 4 | 0 | 0 |

These are counts in the register of 23 December; they move as the CPSC publishes. Recalls that name the company come first. Carrier's 57 title matches are mostly baby carriers, and are labelled as words
in the title. A shorter name ("Polaris") is searched only where the register itself has a company by that name, not by a
word list. A town ("Medina") is not a company, and a bare legal form ("Inc.") is refused, unbilled.

**A final s.** "JCS" and "JC" are two companies, so a name that differs only by a final s now counts as a longer or shorter
name. With an 's it is still the same company: "Dayton's" is "Dayton". A company the register writes both ways ("IKEA North
America Service") has those recalls in the second column, not the first; none is lost.

**Owners and brackets.** An entry can name two companies: "Flushmate, of New Hudson, Mich., a division of Sloan Valve
Company", "... Trading Co. (Example Technology Co., Ltd)". The second one is now found too, as a "longer or shorter
name" match, because the recall is about the first. In a name a caller sends, names in brackets are searched too ("GE
(General Electric)"), and an owner ("Toy Division of Hasbro, Inc.") where the name itself is no company in the register.
"Hospital Corporation of America" is no longer cut to "Hospital". The answer lists every name searched for.

**Towns and states.** After "dba" several brands can follow, so that text is cut at its commas. A town and state behind it are
now dropped first, in entries and in the name sent: "Example LLC d/b/a Widgetco, Franklin, TN" no longer shows Franklin
Corporation's recall as the buyer's own, and 17 entries no longer list "Utah", "Md." or "Hyde Park" as a company. A state code
in brackets ("(MD)") is no longer read as initials, and "formerly of" a town is no former name. Sent as a name, "Franklin" or
"Utah" is still searched. "Lakewood, NJ 08701 USA" without a comma is read the same way, and every ISO country is known by name.
Before a country alone the piece is kept, because it can be a brand ("Toro, USA"); so "dba Widgetco, Franklin, Ireland" still
searches Franklin, and the answer says so.

**Three spellings that found too little.** "KROGER CO/THE" and "Kroger Co The" are read as "Kroger Co., The" (0 before);
"Chick-fil-A" matches its own entry; and a name sent without any capitals, "ge (general electric)", has its brackets read.

**A limit on names.** Each name searched is a pass over the register in which the server answers nobody else. A text that
reads as more than 18 names is refused, unbilled, and never answered in part. The register's fullest entry reads as 18, and
all but two of the 10,298 as 7 or fewer. The worst crafted texts now take about 0.3 seconds on a busy machine (2.4 to 3.5 before).

**The copy.**
- One per process, read on the first call or health check, not at boot. Calls that arrive together share one reading.
- Refreshed after 12 hours in use. If a refresh fails, that is logged and the copy stays until it is 48 hours old; then
  the call fails, unbilled. The health check uses the same copy, so it does not download the register each time.
- A caller waits at most 11 seconds for a first copy, then gets "send the call again in a minute", unbilled. That
  wait does not suspend the tool (circuit breaker); a wait after a failed reading does count against it.
- A copy is refused if it is short (under 10,100 recalls, or 50 fewer than before), over 45 days without a new entry, or
  lacks names or dates, or holds one of the CPSC's error records. No check hangs on one recall number.
- If the CPSC really removes more than 50 recalls, the shorter register is taken over once every reading for 24 hours has
  been that short, which is logged (`cpsc-register-shorter`). Every other check still applies, and so does the floor of 10,100.
- When one of the four downloads fails, the other three are stopped.
- Every answer states when the copy was read, and each reading logs its record count (`cpsc-register-read`).
- Measured against the live source on 24 December: first call 1.6 to 3.4 seconds; about 6 when the CPSC had not answered
  lately. It adds about 35 MB of memory (up to 190 MB more while reading), and the longest pause for other calls
  was 183 ms on a quiet machine; a loaded one takes longer.

**What it still misses.** Of 218 owner names in the register, none. Of 474 names in brackets, these: 50 lower-case
descriptions ("control valve", "out of business"), places, two date ranges, "LP" (a legal form), "formerly of Fairfield" (a town), and "Arcoaire, Comfortmaker"
and one whole sentence, whose companies are each found alone. A town without its state after a dba ("dba Widgetco, Franklin")
cannot be told from a second brand, so it is still searched, and the answer says so. A name of one everyday word ("The Toy Company") is searched as
"Toy" and brings in every company with that word, labelled as a longer name. Also: a brand or parent the recall does not name (TJX for T.J. Maxx), a renamed company, and a company sent as `query`,
which searches titles only. The answer says so each time.

**Changed for callers.** `result_count` is still the number listed. New: `total_matches`, `truncated`,
`matches_by_kind`, `notes`, `register`, `query.company_searched`, and per recall `importers`, `distributors`,
`company_match`. Price, listing and public description are unchanged.

**Proof.** 558 of 558 tests pass in the seven files concerned (archive/receipts/2026-12-24-test-run-us-product-recall-final-s.json).
Without this round's changes 23 of the 224 in the tool's own file fail (archive/receipts/2026-12-24-test-run-us-product-recall-final-s-before.json);
receipts of the rounds before are the `-places-before` and `-owner-names-before` files of the same day. They run on the whole
real register: each of its 10,298 listed company names finds its own recall, except "Limited", which is refused. The first
version of the tests failed on the old code (archive/receipts/2026-12-23-test-run-us-product-recall-name-fix-before.json).

**Deploy.** Live on merge. Startup block 0195 (ledger M135) changes the tool's stored freshness from "Real-time" to
reference data, once, because the manifest cannot change a stored value.

**Open.**
- Past paid calls with a `manufacturer` may have received a false zero. Whether a customer is owed a refund needs a look
  at production, which this session did not take.
- This PR and #1276 both take the raw-read total from 206 to 205. Whichever lands second must set 204.
- `fda-safety-search` (not on sale) had the same kind of fault; its fix is PR #1338.
