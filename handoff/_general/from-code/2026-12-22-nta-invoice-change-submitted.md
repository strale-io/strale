Intent: record that the NTA application-ID change (adding the qualified-invoice-issuer Web-API) was submitted, so the next sessions wait for the completion email.

- Petter, via his browser agent, submitted the main registration on 2026-12-22 at about 15:05 CET; the completion screen confirmed receipt only (本登録受付完了).
- OUTBOX row `nta-invoice-app-id-change-form` is `awaiting_reply`, follow up 2027-01-12 if no completion email.
- Next, when the email arrives: confirm the invoice Web-API works with the existing `NTA_HOUJIN_APP_ID`, then build the T-number check (portfolio plan 1.13) through the onboarding pipeline. Inbox sweeps should look for mail from the NTA invoice system, Junk included.
