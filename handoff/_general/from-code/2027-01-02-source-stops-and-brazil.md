Intent: stop the sources whose terms forbid our use, and put the Brazilian company lookup back on sale. Petter's answers of 2027-01-02: DEC-20270102-G (DQ-60), DEC-20270102-H (DQ-62) and DEC-20270102-D (DQ-54, DQ-56).

Branch `fix/source-stops`, three commits, cut from `docs/source-rules`. The coordinating session reviews and merges.

## What changed

- `hacker-news-search` is in DEACTIVATED. Block 0230 (ledger M169) records the reason and withholds any bundle with it as a step; the catalogue has none. The website and API texts that used it as the example of answers we do not keep no longer name it. The mechanism stays.
- `whois-lookup` and `domain-age-check` refuse .uk, .no, .fr, .br and .biz, second-level endings such as .co.uk included, before any request and without a charge. The list is `apps/api/src/lib/rdap/stopped-endings.ts`. The registries' hosts are prohibited upstreams. `domain-age-check` read IANA's live list of registry services, so it also refuses any other ending that the list sends to one of these hosts (Nominet runs about 75).
- The .com and .net WHOIS backup is gone. Those endings use Verisign's RDAP only; while it is down the call fails without a charge.
- Block 0231 (M170) corrects the stored text of the bundles that promised these endings.
- `brazilian-company-data` is out of DEACTIVATED. Block 0232 (M171) switches it on once, from the exact state block 0181 left. Price EUR 0.05 and the daily ceiling of 180 are unchanged. No bundle in the catalogue has it as a step.

Ledger ids M166 to M168 are left free for blocks 0227 to 0229.

## Relisting a stopped source

Only after the source gives written permission. Hacker News: remove the DEACTIVATED entry, add a once-only block on the pattern of 0232, drop "Currently unavailable." from the manifest, and correct its terms record and prohibited host. An ending: take it out of `stopped-endings.ts`, put the registry's host back, and correct the record and texts.

## After deploy

- The startup log says block 0232 "relisted brazilian-company-data". If it says "check by hand", the row was not as 0181 left it. If it counts withheld solutions, those exist only in production and need relisting by hand.
- `GET /v1/capabilities/brazilian-company-data` answers 200, and one live call answers.
- `GET /v1/capabilities/hacker-news-search` answers 404, and `/x402/catalog` omits it.
- `whois-lookup` for a .co.uk answers that the ending is not covered, and the wallet is unchanged.
- Stored test suites and customers' monitors that use a stopped ending will fail from now on. That needs a database read.
- Run the workflow "Website daily rebuild" by hand.

## Open

- A bundle that gets a .uk, .no, .fr, .br or .biz domain runs its other steps, comes back as partial and is charged in full, as for any step that fails. This matters most for KYB Complete and Invoice Verify in the UK, Norway and France.
- GoDaddy Registry also runs .us, which is still sold. Its terms were not checked in this change.
