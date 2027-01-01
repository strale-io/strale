# Daily mail check

Every morning around 07:10 Stockholm time, a small job reads new mail in Strale's mailbox, Junk
included, saves reply drafts in Outlook and mails the founder one summary. It never sends a reply.
It runs on our own Railway project with the AI account our tools use, so it does not depend on
any Claude account (DEC-20270101-B, DEC-20270101-C).

**Status: built, not switched on.** It does nothing until the setup below is done.

## The one switch

On the Railway service `strale-mail-check`, `MAIL_CHECK_ENABLED`:

- `true`: on. Anything else, or nothing: off.
- To stop it at once: set it to `false`, or tell any Strale session "stop the mail check".
- To take its access away completely as well: remove the app "Strale mail check" under
  <https://myapplications.microsoft.com>, or delete the app registration made below.

## What the founder does once (about ten minutes, on a phone)

Nothing here is a password or a secret. Use the Strale mail account when asked to sign in.

**Part 1: tell Microsoft about the job**

1. Open <https://entra.microsoft.com> and sign in.
2. Menu → **Entra ID** → **App registrations** → **New registration**.
3. Fill in:
   - Name: `Strale mail check`
   - Supported account types: **Single tenant only** (the choice with only your own organisation)
   - Redirect URI: choose **Public client/native (mobile & desktop)** and paste
     `https://api.strale.io/mail-check/signed-in`
4. Tap **Register**. You should see a page with two long codes: **Application (client) ID** and
   **Directory (tenant) ID**. Copy both and paste them to the Strale session.
5. On the same page: **API permissions** → **Add a permission** → **Microsoft Graph** →
   **Delegated permissions** → search `Mail.ReadWrite` → tick it → **Add permissions**.
   Do not tick `Mail.Send`. The job refuses to run if it gets that right.
6. Tap **Grant admin consent** → **Yes**. You should see a green tick beside `Mail.ReadWrite`.

**Part 2: sign in once**

7. When the session says it is ready, a mail called **Mail check: please sign in** arrives. Open the
   link in it, sign in, and tap **Accept**. Microsoft says the app can read and write your mail.
8. You should see a page that says **Thank you**. The first summary follows within a few minutes.

That sign-in renews itself every day. A new one is needed only if it is taken away, for example by
a password change, or if the job has been off for about 90 days. Then the same mail comes again.

## What a session does on Railway

Steps and settings are in `apps/api/railway-config.md`, section `strale-mail-check`. Merge and deploy
the API first: its start creates the four tables.

## What it does each morning

- Reads mail that arrived since the last finished run, in Inbox and Junk, at most 150 mails a run,
  oldest first. The rest comes the next day, and the summary says so. The first run looks three days back.
- Skips what is already answered, in the thread or in a later mail to the same person, and threads that
  already have a draft.
- Gives the AI one mail at a time: no tools, no other mail, at most 12,000 characters. Attachments are
  never opened.
- Saves a draft only to the person who wrote. Code checks each one: links only to our own public pages,
  amounts and numbers only from our public facts or the mail, no meetings, promises, terms, customers or
  long dashes. A draft that fails is thrown away and the mail goes on the founder's list.
- Mails the summary: drafts, mails to decide on with a suggestion, and every skipped mail with a reason.
  Strale's own automatic mails are counted per sender.
- With nothing new, or only Strale's own automatic mails, it says nothing, except one line a week.

Replies use the public facts (`/v1/platform/facts`) and the website's `llms.txt`, nothing else. A question
they do not answer goes on the founder's list.

## Cost

One limit of EUR 10 per calendar month for everything, in `apps/api/src/lib/mail-check/spend.ts`: EUR 1 set
aside for the server, EUR 9 for the AI. Before each call, the most it could cost is taken out of the month;
if that does not fit, there is no call. At the limit, new mail is still listed, but not read by the AI. The
tools' own daily limit is separate, and neither can use up the other's.

Expected, with 4,000 tokens in and 1,500 out per mail at $0.10 and $0.50 per million tokens
(prices read 2027-01-01; EUR 1 = USD 1.08). That is $0.00115 per mail:

| Mails a day | AI per month | With the server (at most EUR 0.10) |
|---|---|---|
| 20 | $0.69 = EUR 0.64 | EUR 0.74 |
| 50 | $1.73 = EUR 1.60 | EUR 1.70 |
| 150 | $5.18 = EUR 4.79 | EUR 4.89 |

The next larger model costs twenty times as much: about EUR 13 a month at 20 mails a day, over the limit.

## What is stored

In our database: when it ran, how many drafts, decisions and skips, error codes, the month's cost, a keyed
hash of each mail's id (90 days after it was listed) and the sign-in, encrypted. No text, address or subject
from a mail is in the database, the logs or the alerts. The key is only on the mail-check service, so the
public API cannot open the sign-in. The mail itself goes to the AI provider, and the summary goes through our
mail service, Resend.

## When something is wrong

It tries at 07:10 and then hourly, up to two more times (one in winter). If two runs fail, or if trying again
cannot help, an alert goes out. The API also raises one if nothing has finished for 28 hours.
Alerts carry a code and nothing from a mail:

| Code | Meaning | What to do |
|---|---|---|
| `settings_incomplete` | A variable is missing or has the wrong form | The alert names it |
| `sign_in_not_done` | The sign-in link was not used in time | Use the link in the newest mail |
| `sign_in_mail_not_sent`, `summary_not_sent` | Resend did not accept our mail | Look at Resend |
| `sign_in_can_send_mail` | The app was given `Mail.Send` | Remove that permission in Entra |
| `sign_in_lacks_mail_access` | `Mail.ReadWrite` is missing | Part 1, steps 5 and 6 |
| `sign_in_other_account` | Someone signed in with another account | Use the link with the right one |
| `sign_in_invalid_client` | Microsoft expects a secret | In the app: **Authentication** → **Allow public client flows** → Yes |
| `mailbox_http_…`, `mailbox_unreachable`, `sign_in_unreachable` | Microsoft did not answer as expected | Wait for the next run; look deeper if it lasts |
| `ai_unavailable` | The AI provider did not answer, or its account is out of credit | Look at the AI account |
| `public_facts_unavailable` | The API or website did not answer | Look at those |
| `spend_not_countable`, `unexpected_…` | Our database or code | Look at the service's log |
| `cut_off` | A run was stopped halfway | Nothing. The next run continues, without second drafts |

## Why it is built this way

- **A service of its own.** The API opens pages that callers name, so the mailbox sign-in must not be there.
  GitHub Actions is out because this repository's logs are public.
- **The founder's sign-in, not an app-wide one.** App-wide access has to be limited to one mailbox with
  PowerShell and needs a secret or certificate that runs out. This one has no secret, can be done on a phone
  and renews itself. Signing in with a typed code is blocked by Microsoft's default security settings.

## Unconfirmed until the first real run

- That the registration page takes our `https` address under **Public client/native**. Microsoft's
  documentation allows `https` there. If the page refuses it: register without one, then **Authentication** →
  **Add a platform** → **Mobile and desktop applications** → paste it as the custom address.
- That the founder's account may register apps and grant consent. It needs an administrator role.
- That Entra lets you in without an Azure subscription. Microsoft's guide lists one as needed.
- The exact button names on a phone.
- How good the drafts are. It was tested with stand-ins only, never with the real mailbox or the real AI.
- That Outlook shows the earlier mails under a draft. They stay in the thread in any case.
- Whether Railway charges for building the second service. The watch paths keep builds rare.

## Microsoft and Railway pages used (read 2027-01-01)

- <https://learn.microsoft.com/entra/identity-platform/quickstart-register-app>
- <https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow>
- <https://learn.microsoft.com/entra/identity-platform/refresh-tokens>
- <https://learn.microsoft.com/graph/api/message-createreply>
- <https://docs.railway.com/cron-jobs>, <https://docs.railway.com/pricing>
