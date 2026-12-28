# Send the notice about the price changes

One email to everyone who has an account, about two changes that start on
1 January 2027: the monthly limit on free calls, and the price of
`officer-pep-screen`. It has to be out before then. You start it
from GitHub, on a phone if you like. No key is moved or copied: the server
already has the mail key and the accounts.

Nothing is sent to account holders until you have approved the text, approved
the run and entered a code that is sent only to you.

GitHub's pages for this repository are public. The number of accounts, the
addresses, the text and the code are therefore never shown there. You get the
number and the code by email, at petter@strale.io. GitHub does not show what you
type into **Code** on the run's page (checked 24 December 2026), and we do not
print it.

## When

- **Run `test` as soon as this is live,** with a draft of the text if it is not
  approved yet. It writes to nobody but you. Only the
  test email says how many accounts there are, which Resend plan we have, and
  whether one day is enough.
- **The last day to send is 31 December 2026.** Both changes start at midnight
  UTC, which is 01:00 Swedish time on 1 January.
- On the free plan a run sends at most about 70 a day. The day changes at 01:00
  Swedish time, so 30 and 31 December together give about 140. With more accounts
  than that, start earlier or change the plan first (see below).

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
2. Choose the action, enter the date `2027-01-01`, and click the green
   **Run workflow**.
3. Open the run, click **Review deployments**, tick `account-notice`, and click
   **Approve and deploy**. GitHub may then ask for a second approval, for
   `production-onboarding`: approve it the same way.

| Action | What it does |
|---|---|
| `check` | Sends nothing. Says whether the date, the text and the mail service are in place. You can skip it. |
| `test` | Two emails to petter@strale.io only: the notice exactly as it will look, and one with the number of accounts, the time it takes and a code. |
| `send` | Needs the code. Emails the account holders. You get one email when it starts and one when it stops. |

So: `test`, read both emails, then `send` with the code. To stop there, do
nothing. The code works for seven days, and only for that text, date and number
of accounts. If one of them has changed, run `test` again.

Always start a new run. **Re-run** on an old one is refused, because it would
not ask for your approval again.

The date is the day the changes start. It may lie ahead: with `2027-01-01`,
everyone who has an account when you run it gets the email. If the start moves,
use the new date.

Each new or closed account changes the number, and the old code then stops
working ("The number of accounts has changed"). Run `test` again and use the new
code. Nobody gets the email twice. Do `test` and `send` one last time in the
evening of 31 December: only those who signed up since the last run get it.

## Time and Resend's limits

It sends one email a second, so 100 accounts take a little under two minutes.

- See the plan and the use this month: <https://resend.com/settings/usage>.
  Change plan: <https://resend.com/settings/billing>.
- The free plan allows 100 emails a day and 3,000 a month, over everything we
  send. The day starts at midnight UTC, 01:00 Swedish time. Paid plans
  have no daily limit.
- When the quota is used up, Resend refuses the email and does not send it later.
  Our welcome and key recovery emails would then be lost, not delayed.
- On the free plan the run therefore stops when 70 of the day's 100 are used, or
  2,700 of the month's 3,000. Run `send` again the next day with the same code.
  The test email says how many fit today.
- If Resend's answer does not show which plan we have, the same stops apply, and
  we count the notices ourselves.

## The email you get when it stops

Its subject says what to do:

- **finished** — everyone has it. Nothing more to do.
- **finished, except … that Resend refused** — Resend does not take those
  addresses. The next run tries them again, last. Nothing more to do.
- **stopped, … left** — the email says why. Run `send` again with the same code.
- **… unclear, run send again before …** — we got no clear answer from Resend.
  Run `send` again before that time with the same code. It settles them without a
  second email to anyone.
- **… unclear, look them up in Resend** — it is too late for that. The email
  lists the addresses. Look each one up at <https://resend.com/emails>, which
  keeps 30 days. If the notice is there, it was sent. If it is not, forward the
  notice to that person yourself. These stay listed as unclear in later emails.

If no such email comes, the server was probably restarted. Run `test`: it says
how far it got. Then run `send` again. Nobody gets it twice.

An address that bounces, or that Resend has on its own stop list, counts as sent
here. Resend shows it as bounced or suppressed.

## For sessions

- A session never starts, approves or repeats a run, and never sets the text.
- Record: table `account_notices` (account id, fingerprint of the text, time,
  Resend's message id). `sent_at` and `refusal` both empty means "unclear".
- Codes: table `account_notice_codes`, hashed. Only `test` makes one.
- Once it has been sent, commit the text to the repository so that the
  fingerprint can be checked later (white space at the ends and in empty lines is
  removed first), and delete the secret `ACCOUNT_NOTICE_TEXT`.
- Verify after deploy: both tables exist, and the same request as in `run-onboarding.md`, to
  `/v1/internal/account-notice`, answers 401 and not 404.
- Code: `apps/api/src/lib/account-notice.ts`.
