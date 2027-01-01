Intent: let someone with a spreadsheet, or an agent with one API call, check up to 1,000 emails, IBANs or websites at today's prices. Built and switched off.

- **Switch:** `CHECK_A_LIST_LIVE` in `apps/api/src/lib/lists/config.ts`. At 0 the page is not built and `/v1/lists` answers 404. Turning
  it on needs Petter's yes to the page's sentences, and the routes moved from `openapi-internal-routes.ts` to the public API document.
- **How it charges:** each different value is one ordinary `POST /v1/do` with its own idempotency key, so a repeat after a crash returns
  the stored answer and never a second charge. A list never costs more than the total the buyer confirmed.
- **Deletion:** file and answers go 7 days after upload, unstarted files after 24 hours (`lib/lists/purge.ts`). This runs also when switched off.
- **Left out:** VAT numbers. No terms on file say that the EU's VIES service may be used in bulk. Domain age: registries limit automated volume.
- **Open for Petter:** the price of an email list (€0.03 each here; `email-validate-bulk` costs €0.15 per 100), 7 days, the sentences.
- **Not tried:** real email and website answers in a list; the local copy has no outside network.
