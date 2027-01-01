# Daily mail check

Every morning around 07:10 Stockholm time, a small job reads new mail in Strale's mailbox, Junk
included, saves reply drafts in Outlook and mails the founder one summary. It never sends a reply.
It runs on our own Railway project with the AI account our tools use, so it does not depend on
any Claude account (DEC-20270101-B, DEC-20270101-C).

**Status: the service exists on Railway since 1 January 2027 and is switched off.** It does nothing until the
setup below is done. The founder approved the Privacy page's text about mail on 1 January 2027 (DEC-20270101-H). That
text must be live before the switch is set to `true`. No mail to customers is needed first.

## The one switch

On the Railway service `strale-mail-check`, `MAIL_CHECK_ENABLED`:

- `true`: on. Anything else, or nothing: off.
- To stop it at once: set it to `false`, or tell any Strale session "stop the mail check".
- To take its access away completely as well: open <https://entra.microsoft.com> → **Entra ID** →
  **App registrations** → **Strale mail check** → **Delete**, tick the box if there is one, and tap
  **Delete** again. This works whoever gave the consent. From then on the job gets no new access.
  What it already holds runs out by itself, normally within an hour and a half, so set the switch to
  `false` as well.
- Microsoft's own list, <https://myapps.microsoft.com> → the app's **…** → **Manage your application** →
  **Revoke permissions**, works only for consent you gave for yourself, as in step 6 below. It cannot take
  back consent given for the whole organisation. Deleting the registration is the sure way.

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
   Do not tick `Mail.Send`. The job stops if it is ever given the right to send.
   Do not tap **Grant admin consent** either: that would allow the app for everyone in the organisation.

**Part 2: sign in once**

6. When the session says it is ready, a mail called **Mail check: please sign in** arrives. Open the
   link in it, sign in, and tap **Accept**. Microsoft says the app can read and write your mail. If there
   is a box **Consent on behalf of your organization**, leave it empty: then it is for your mailbox only.
7. You should see a page that says **Thank you**. The first summary follows within a few minutes.

That sign-in renews itself every day. A new one is needed only if it is taken away, for example by
a password change, or if the job has been off for about 90 days. Then the same mail comes again.

## What a session does on Railway

Steps and settings are in `apps/api/railway-config.md`, section `strale-mail-check`. Merge and deploy
the API first: its start creates the four tables.

## First switch-on: check these by hand

No test can show these, because nothing has run against the real mailbox yet. The session goes through them
with the founder.

**Before the switch is set to `true`**

1. **DMARC, SPF and DKIM for our own domain.** They let Outlook tell our own mail from a forged one. Look up:
   - DMARC, TXT record `_dmarc.strale.io`: `p=quarantine` or `p=reject`.
   - SPF, TXT record `send.strale.io`: it names the servers of our mail service, Resend.
   - DKIM, TXT record `resend._domainkey.strale.io`: it is there, and Resend shows the domain as verified.

   All three were in place on 2026-11-05. Then open the message headers of a recent mail from
   `noreply@strale.io` and find `Authentication-Results`. It should say `spf=pass`, `dkim=pass` and `dmarc=pass`.
   If one is missing, put that right first and leave the switch off.

**At the first run.** If one of these is wrong, set the switch to `false` and find out why before the next morning.

2. **Return address:** the registration page accepts `https://api.strale.io/mail-check/signed-in`.
3. **The account may consent:** the sign-in page lets the founder tap **Accept**. If it says **Need admin
   approval**, the account is not an administrator: stop there and tell the session.
4. **Consent screen:** it asks to read and write mail and says nothing about sending mail. The box
   **Consent on behalf of your organization**, if there is one, is empty. If it mentions sending: tap
   **Cancel** and remove `Mail.Send` in the app registration.
5. **First drafts:** each one is in the right thread in Outlook, goes to the person who wrote and to nobody
   else, with Cc and Bcc empty. Read them all before sending any.
6. **The summary is in the Inbox, not in Junk.** In Junk it counts as a possibly forged mail from our own
   domain, and then there is a summary every day, also when nothing else came. If it is there:
   - Check first that it is ours: `dmarc=pass` in its headers. If not, leave it in Junk.
   - Mark that one mail as not junk (the button may be called **Not junk** or **It's not junk**; menu names
     not confirmed). If Outlook offers to trust the sender from now on, say no.
   - Do item 1 again and repair the SPF or DKIM record that fails. Look again the next morning.

   **Never add `noreply@strale.io` or `strale.io` to Safe Senders or any other allowlist.** Microsoft says
   that mail from a safe sender skips the filters for spam, spoofing and phishing, except what it is most
   sure is phishing, and that this gives a high risk of attackers getting through. A forged mail from our own
   address could then land in the Inbox.
7. **No second drafts:** after the next morning's run, no thread has two drafts from the job. Starting it again
   on the same day proves nothing: it ends at once with `not_due` when that day is done.
8. **The bill:** after the first runs, the month's row in `mail_check_spend` (`spent_micro_eur`, a million to the
   euro, and `calls`) matches what the AI provider's usage page shows for that model and day, at EUR 1 = USD 1.08. Our
   figure may be a little higher, never lower.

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
  **The list of forbidden phrases is not complete and cannot be.** A promise can always be worded in a way it
  does not know, and a stranger's mail can try to bring that about. The real control is that the founder reads
  every draft before sending it.
- Mails the summary: drafts, mails to decide on with a suggestion, and every skipped mail with a reason.
  Mails that say they are Strale's own automatic ones are listed by sender and subject, with a count. The
  summary says "it says it is", because a sender can be forged.
- Lists any other mail that says it comes from our own domain apart from the rest, because a sender can be
  forged. No draft is written for those. The automatic senders it knows are `noreply@` and the daily digest.
- Sends a summary on every day with mail, also when all of it is Strale's own. With no new mail at all it
  says nothing, except one line a week. Its own summary from the day before does not count as new mail, or
  there would be one every day for ever. It is listed whenever a summary goes out.
- If Microsoft gives an error for one mail, it is listed as "could not be read" or "could not be answered" and the
  others go on as usual. The next run tries it once more. If it fails again it is listed again and then left.
  If more new mails fail than work, there is an alert beside the summary.
- If Microsoft stops answering altogether, also for a plain list, that is an outage: no summary, a new try an hour
  later, and an alert after the second failed run. Nothing is lost; the next run that works picks it all up.
- Takes no new mail after 40 minutes, because the sign-in lasts about an hour, but always at least one. The rest
  comes the next day.
- Reads the Inbox list before and after the Junk list, so a mail that is moved between them meanwhile is found.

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
hash of each mail's id (for 90 days, and removed then also when the switch is off) and the sign-in, encrypted. No text, address or subject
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
| `sign_in_lacks_mail_access` | `Mail.ReadWrite` is missing | Part 1, step 5, then sign in again |
| `sign_in_answer_incomplete` | Microsoft's sign-in answer had no lasting sign-in | Wait for the next run; look deeper if it lasts |
| `sign_in_other_account` | Someone signed in with another account | Use the link with the right one |
| `sign_in_invalid_client` | Microsoft expects a secret | In the app: **Authentication** → **Allow public client flows** → Yes |
| `mailbox_http_…`, `mailbox_unreachable`, `sign_in_unreachable` | Microsoft did not answer as expected | Wait for the next run; look deeper if it lasts |
| `mailbox_answer_too_large`, `mailbox_answer_unreadable` | A list from Microsoft was over 8 MB, or not in the expected form | Wait for the next run; look deeper if it lasts. If it is only one mail, that mail is listed |
| `draft_not_confirmed` | Outlook answered, but not with a draft. Shown only in the service's log | Look for a draft in that thread; the next run tries once more |
| `mailbox_request_not_allowed` | Our own closed list refused a request, for example a next-page link to another address | Look at the code before running it again |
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
- That the founder's account is an administrator. Microsoft's usual setting lets only an administrator allow
  `Mail.ReadWrite`, also for their own mailbox. If the sign-in page says **Need admin approval**, the account
  is not one: stop there and tell the session.
- That Entra lets you in without an Azure subscription. Microsoft's guide lists one as needed.
- The exact button names on a phone, and Outlook's menu names for marking a mail as not junk.
- How good the drafts are. It was tested with stand-ins only, never with the real mailbox or the real AI.
- That Outlook shows the earlier mails under a draft. They stay in the thread in any case.
- Whether Railway charges for building the second service. The watch paths keep builds rare.

## Microsoft and Railway pages used (read 2027-01-01)

- <https://learn.microsoft.com/entra/identity-platform/quickstart-register-app>
- <https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow>
- <https://learn.microsoft.com/entra/identity-platform/refresh-tokens>
- <https://learn.microsoft.com/graph/api/message-createreply>
- <https://learn.microsoft.com/entra/identity/enterprise-apps/manage-app-consent-policies>: who may allow `Mail.ReadWrite`
- <https://learn.microsoft.com/entra/identity-platform/application-consent-experience>: the organisation box is off unless ticked
- <https://learn.microsoft.com/entra/identity-platform/howto-remove-app>, and Microsoft's support page on
  editing or revoking permissions in the My Apps portal: how to stop it
- <https://learn.microsoft.com/defender-office-365/create-safe-sender-lists-in-office-365>: what a safe sender skips
- <https://learn.microsoft.com/defender-office-365/email-authentication-dmarc-configure>: DMARC, and reading the headers
- <https://docs.railway.com/cron-jobs>, <https://docs.railway.com/pricing>
