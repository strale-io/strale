# Send the notice about free calls

One email to everyone who had an account before a date you give. You start it
from GitHub, on a phone if you like. No key is moved or copied: the server
already has the mail key and the accounts.

Nothing is sent to account holders until you have approved the text, approved
the run and entered a code that only you receive.

GitHub's pages for this repository are public. The number of accounts, the
addresses and the text are therefore never shown there. You get the number by
email, at petter@strale.io.

## Before the first run (once)

1. **Approval.** Open <https://github.com/strale-io/strale/settings/environments>.
   Click **New environment**, type `account-notice`, click **Configure environment**.
   Tick **Required reviewers**, add yourself, leave **Prevent self-review**
   unticked, and click **Save protection rules**. Without this every run stops
   with "Nobody approved this run".
2. **Text.** On the same page, open `production-onboarding`. Under **Environment
   secrets**, click **Add environment secret**. Name: `ACCOUNT_NOTICE_TEXT`.
   Value: the approved text, in this form:

   ```
   Subject: the subject line

   The message, as plain text.
   ```

   Click **Add secret**. GitHub does not show it again; the test email does.

## Each run

1. Open <https://github.com/strale-io/strale/actions/workflows/account-notice.yml>
   and click **Run workflow**. Keep the branch **main**.
2. Choose the action, enter the date `2026-12-29`, and click the green
   **Run workflow**.
3. Open the run, click **Review deployments**, tick `account-notice`, and click
   **Approve and deploy**.

| Action | What it does |
|---|---|
| `check` | Sends nothing. Says whether the date, the text and the mail service are in place. You can skip it. |
| `test` | Two emails to petter@strale.io only: the notice exactly as it will look, and one with the number of accounts, the time it takes and a code. |
| `send` | Needs the code. Emails the account holders. You get one email when it starts and one when it stops. |

So: `test`, read both emails, then `send` with the code. To stop there, do
nothing. The code stops working if the text, the date or the number of accounts
has changed; then run `test` again.

The date must be the one in `apps/api/src/lib/free-calls-notice-period.ts`
(`LIMIT_LIVE_AT`), midnight UTC. Run `test` and `send` after that moment, 01:00
Swedish time on 29 December, and one round covers everyone. If you start
earlier, do another round after it: only those who signed up in between get the
email.

## Time and Resend's limits

It sends one email a second, so 100 accounts take a little under two minutes.

- See the plan and the use this month: <https://resend.com/settings/usage>.
  Change plan: <https://resend.com/settings/billing>.
- The free plan allows 100 emails a day and 3,000 a month, over everything we
  send. The day starts at midnight UTC, 01:00 Swedish time in winter. Paid plans
  have no daily limit.
- When the quota is used up, Resend refuses the email and does not send it later.
  Our welcome and key recovery emails would then be lost, not delayed.
- On the free plan the run therefore stops when 70 of the day's 100 are used, or
  2,700 of the month's 3,000. Run `send` again the next day with the same code.
  The test email says how many fit today.

## If something goes wrong

- **No second email.** The server was probably restarted. Run `test`: it says how
  far it got. Then run `send` again. Nobody gets it twice.
- **"Unclear".** We do not know whether Resend sent it, and a day has passed. It
  is not sent again. A session compares those accounts with
  <https://resend.com/emails>, where Resend keeps 30 days.
- **An address that bounces** counts as sent here. Resend shows it as bounced.

## For sessions

- A session never starts, approves or repeats a run, and never sets the text.
- Record: table `account_notices` (account id, fingerprint of the text, time,
  Resend's message id). `sent_at` and `refusal` both empty means "unclear".
- Once it has been sent, commit the text to the repository so that the
  fingerprint can be checked later, and delete the secret `ACCOUNT_NOTICE_TEXT`.
- Verify after deploy: the same request as in `run-onboarding.md`, to
  `/v1/internal/account-notice`, answers 401 and not 404.
- Code: `apps/api/src/lib/account-notice.ts`.
