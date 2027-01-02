Intent: stop the sources whose terms forbid our use, and put the Brazilian company lookup back on sale. Petter's answers of 2027-01-02: DEC-20270102-G (DQ-60), DEC-20270102-H (DQ-62) and DEC-20270102-D (DQ-54, DQ-56).

Branch `fix/source-stops`, cut from `docs/source-rules`. The coordinating session reviews and merges.

## What changed

- `hacker-news-search` is in DEACTIVATED. Block 0230 (ledger M169) records the reason and withholds any bundle with it as a step; the catalogue has none. The website and API texts that used it as the example of answers we do not keep no longer name it. The mechanism stays.
- `whois-lookup` and `domain-age-check` refuse .uk, .us, .no, .fr, .br and .biz, second-level endings such as .co.uk included, before any request and without a charge. The list is `apps/api/src/lib/rdap/stopped-endings.ts`. The registries' hosts are prohibited upstreams. `domain-age-check` read IANA's live list of registry services, so it also refuses any other ending that the list sends to one of these hosts (Nominet runs about 75).
- .us is not among the five endings of DEC-20270102-H. Its registry, Registry Services, LLC (GoDaddy Registry), says in the usTLD privacy policy (https://www.about.us/policies/ustld-privacy-policy, read 2027-01-02): "We also prohibit the copying, compilation, repackaging, or dissemination or usTLD WHOIS data." It stopped under DEC-20261023-A, which allows no resale against a source's terms.
- Both tools also refuse the 16 other endings Afnic runs: .re, .pm, .tf, .wf, .yt, .paris, .bzh, .alsace, .corsica, .ovh, .museum, .leclerc, .sncf, .total, .bostik and .mma. Each has a lookup host of its own. IANA's root database page of each one names Afnic as manager (the first five) or technical contact.
- The .com and .net WHOIS backup is gone. Those endings use Verisign's RDAP only; while it is down the call fails without a charge.
- Block 0231 (M170) corrects the stored text of every bundle that runs `whois-lookup`, and the description of the input that takes the domain in KYB Complete (`domain`) and Invoice Verify (`sender_domain`).
- In a bundle, a check we do not offer for the input is stored as `{ skipped: true, not_covered: true, reason }`. The risk narrative counts it as neither passed nor failed, and its summary says "WHOIS is not offered for .uk domains". A charged run whose failed steps would answer the same is told not to rerun.
- The free `do` tool no longer suggests `whois-lookup` for a stopped ending.
- `brazilian-company-data` is out of DEACTIVATED. Block 0232 (M171) switches it on once, from the exact state block 0181 left. Price EUR 0.05 and the daily ceiling of 180 are unchanged. No bundle in the catalogue has it as a step.

Price choice: a bundle that skips WHOIS for this reason keeps its price. WHOIS costs 2 cents on its own, every other check runs and is delivered, and the bundle's text and input name the limit before the purchase. It is not `platform_withheld`, because that marker refunds the whole run. It is for a step the customer was told they would get.

Ledger ids M166 to M168 are left free for blocks 0227 to 0229.

## Relisting a stopped source

Only after the source gives written permission. Hacker News: remove the DEACTIVATED entry, add a once-only block on the pattern of 0232, drop "Currently unavailable." from the manifest, and correct its terms record and prohibited host. An ending: take it out of `stopped-endings.ts`, put the registry's host back, and correct the record and texts.

## After deploy

- The startup log says block 0232 "relisted brazilian-company-data". If it says "check by hand", the row was not as 0181 left it. If it counts withheld solutions, those exist only in production and need relisting by hand.
- `GET /v1/capabilities/brazilian-company-data` answers 200, and one live call answers.
- `GET /v1/capabilities/hacker-news-search` answers 404, and `/x402/catalog` omits it.
- The live rows of KYB Complete and Invoice Verify have the new input description. The block replaces it only where the live text is exactly the old one, and the live rows were not read.
- `whois-lookup` for a .co.uk answers that the ending is not covered, and the wallet is unchanged.
- Stored test suites and customers' monitors that use a stopped ending will fail from now on. That needs a database read.
- Run the workflow "Website daily rebuild" by hand.

After a rollback, block 0232 does not act again. It runs once, and its ledger row stays. An older build still lists `brazilian-company-data` as deactivated and switches it off when it starts; deploying this build again does not switch it back on. Check the row then, and relist it with a new block.

## Open

- IANA lists GoDaddy Registry as technical contact of about 170 more endings, such as .club, .tv, .vip and .nyc, among the 308 whose lookup host has the form `rdap.nic.<ending>`. `whois-lookup` never covered them; `domain-age-check` still does. Whether the terms read for .biz also apply to them was not checked.
- The mails to Afnic and GoDaddy Registry ask for .fr and .biz only. They do not mention the 16 other Afnic endings or .us.
