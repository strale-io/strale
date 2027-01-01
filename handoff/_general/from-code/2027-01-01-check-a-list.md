Intent: let someone with a spreadsheet, or an agent with one API call, check up to 1,000 emails, IBANs or websites at today's prices. Built and switched off.

- **Switch:** `CHECK_A_LIST_LIVE` in `apps/api/src/lib/lists/config.ts`. At 0 the page is not built and `/v1/lists` answers 404. Turning
  it on needs Petter's yes to the page's sentences, and the routes moved from `openapi-internal-routes.ts` to the public API document.
- **How it charges:** each call is one ordinary `POST /v1/do` with its own idempotency key, so a repeat after a crash returns the
  stored answer and never a second charge. A list never costs more than the total the buyer confirmed. What it cost is read from the
  calls' transactions, not kept a second time.
- **Email takes the cheaper tool:** `email-validate` up to four addresses, `email-validate-bulk` (100 a call) above that, at live prices.
- **Limits:** 4 calls a list, 8 in all, one request at a time and at most one a second to one website. A call that died stops counting
  after 90 seconds. `closeInterruptedFreeCalls` (every reconciler tick, all accounts) ends free calls a crash left open; before, only
  an account that ran out of free calls had its own closed.
- **Deletion:** the file and answers go 7 days after upload, unstarted files after 24 hours (`lib/lists/purge.ts`), whatever the
  switch says and whatever the calls are doing. An upload's `Idempotency-Key` leaves a hash for 90 days, so a late repeat is refused.
- **DNS:** when the caller's domain does not answer but Strale's resolver does, the failure no longer counts towards closing the tool
  for everyone (`dnsFailure` in `capabilities/lib/bounded-dns.ts`). A null MX (RFC 7505) now reads as "accepts no email" in both email tools;
  `mx-lookup`, `domain-reputation`, `email-deliverability-check` and `email-auth-check` still count it as a mail server.
- **Left out:** VAT numbers. No terms on file say that the EU's VIES service may be used in bulk. Domain age: registries limit automated volume.
- **Open for Petter:** email lists at the bulk price, 7 days, the sentences.
