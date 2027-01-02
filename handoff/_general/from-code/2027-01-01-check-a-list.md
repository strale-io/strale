Intent: let someone with a spreadsheet, or an agent with one API call, check up to 1,000 emails, IBANs or websites at today's prices. Switched on by Petter on 2 January 2027
("turn it on but also show me the page").

- **Switch:** `CHECK_A_LIST_LIVE` in `apps/api/src/lib/lists/config.ts`. At 0 the page is not built, `/v1/lists` answers 404 and the
  API document leaves the routes out. They are described in `openapi-lists.ts`. Switching off: set it to 0 and list the routes in
  `openapi-internal-routes.ts` again (a test says so).
- **How it charges:** each call is one ordinary `POST /v1/do` with its own idempotency key, so a repeat after a crash returns the
  stored answer and never a second charge. A list never costs more than the total the buyer confirmed. What it cost is read from the
  calls' transactions, not kept a second time.
- **Free calls are counted before the price is shown:** the maximum is what the list costs after them, and email takes the cheaper of
  `email-validate` and `email-validate-bulk` (100 a call) on that total. The free calls run first, with a maximum of 1 cent; if they were used up
  elsewhere, the list stops instead of charging more than the buyer agreed to.
- **A late answer never rewrites a closed call (all of `/v1/do`, batch and bundles):** an update that ends a call needs the call to be open
  still (`lib/do/late-call.ts`). Before, a free call, background job or bundle that answered after the reconciler had closed it changed its
  own record, and its public proof stopped matching. The caller now gets an error, and nothing is charged.
- **Limits:** 4 calls a list, 8 in all, one request at a time and at most one a second to one website. A call that died stops counting
  after 90 seconds. `closeInterruptedFreeCalls` (every reconciler tick, all accounts) ends free calls a crash left open, 25 at a time;
  before, only an account that ran out of free calls had its own closed. Watch `free_calls_closed` in the `reservation-reconcile` log line.
- **Deletion:** the file and answers go 7 days after upload, unstarted files after 24 hours (`lib/lists/purge.ts`), whatever the
  switch says and whatever the calls are doing. An upload's `Idempotency-Key` leaves a hash for 90 days, so a late repeat is refused.
- **The hash of the input goes too:** `transactions.idempotency_fingerprint` is now in `customer-content.ts`, so a deleted list, the 90-day
  and 3-year sweeps and account closure all clear it. The integrity hash does not cover it. Rows redacted before this keep theirs, and
  `DELETE /v1/transactions/{id}` has its own column list and still leaves it.
- **Hourly spend limits:** a list waits while the hour can make room. When one call costs more than the whole limit, it stops with
  `account_hourly_limit_too_low` or `key_hourly_limit_too_low`, and can be continued once the limit is raised.
- **DNS:** when the caller's domain does not answer but Strale's resolver does, the failure no longer counts towards closing the tool
  for everyone (`dnsFailure` in `capabilities/lib/bounded-dns.ts`). A null MX (RFC 7505) now reads as "accepts no email" in both email tools;
  `mx-lookup`, `domain-reputation`, `email-deliverability-check` and `email-auth-check` still count it as a mail server.
- **Example address:** example.com now states that it accepts no email, so our examples use hello@strale.io (on the website one constant,
  `apps/web/src/content/contact.ts`; guides use `{{fact:support_email}}`). In `packages/*` that shows from the next release.
  Left at example.com: the example `email-validate` publishes to paying agents (its manifest, the reviewed row in
  `x402-discovery-metadata.ts` and the stored health check, which still passes but now answers `valid: false`) and the bundle
  examples in the database (`john@`, `sales@`). They need one change together, with a migration.
- **Left out:** VAT numbers. No terms on file say that the EU's VIES service may be used in bulk. Domain age: registries limit automated volume.
- **Not linked yet:** the page is in no menu and no sitemap, and is `noindex`, so a person reaches it only by its address.
- **Open for Petter:** where the page is linked from, and one sentence on the Privacy page: its section 6 gives one storage time for
  everything sent to the API, and a checked list goes sooner (7 days; 24 hours if it is not started).
