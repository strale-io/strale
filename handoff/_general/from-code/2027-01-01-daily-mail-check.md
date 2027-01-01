Intent: read the company mailbox every day and save reply drafts, without depending on any Claude account.

- **Where:** `apps/api/src/lib/mail-check/`, started by `apps/api/src/jobs/daily-mail-check.ts` as its own Railway
  cron service. The API process has three small parts: the tables (block 0218), the page Microsoft returns to after
  the sign-in (`routes/mail-check.ts`) and an hourly look at whether the job still finishes (`jobs/mail-check-watch.ts`).
- **Off** until the service exists and `MAIL_CHECK_ENABLED` is `true` on it. Nothing on Railway has been created.
- **Never sends:** `mailbox.ts` has a closed list of requests, and the job stops if its sign-in may send mail.
- **AI client:** `createAnthropicClientPaidBy(allowance)` is for a caller with its own allowance. The mail-check job shuts the
  tools' allowance (`closeToolsAllowance`), so a call there without its own is refused. For the tools nothing changes.
- **Tested** against stand-ins for Microsoft and the AI, and a real local database. Never against the real ones.

Left, in this order: review and merge; founder steps, part 1 in `docs/operations/daily-mail-check.md`; create the service as
in `apps/api/railway-config.md`; founder signs in; read the first summary and drafts together with the founder. The Privacy
page does not mention reading business mail yet.
