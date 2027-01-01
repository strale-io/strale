Intent: give someone who lost their API key a page that replaces it, so an "account already exists" message is no longer a dead end.

- New page `/new-key` (`apps/web/src/pages/new-key.astro`, `src/scripts/new-key.ts`, `src/lib/new-key.ts`). It uses `POST /v1/auth/recover` and `POST /v1/auth/recover/confirm` as they are; nothing in the API changed.
- Linked from the sign-up form when the address is taken, the foot of `/signup`, `/topup`, `/docs`, `/docs/api` and the footer. Out of the sitemap, like `/topup`.
- The page never says whether an address has an account. If the answer to the code is lost, it says that the old key may have stopped working.
- Not done: the recovery email still shows only a command; it could link to `/new-key`.
- Overlaps with the pull request for the first call after sign-up (`claude/first-call-after-signup`) in the sign-up form's message for a taken address. When both are in, that message should point to this page instead of asking people to email.
