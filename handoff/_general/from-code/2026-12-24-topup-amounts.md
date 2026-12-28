Intent: suggest €250 and €500 top-ups, keep one list of suggested amounts, and make automatic top-up easy to find on `/topup`.

Branch `claude/topup-amounts`.

- `SUGGESTED_TOPUP_CENTS` in `apps/api/src/lib/pricing-constants.ts` is the one list. The wallet route,
  `GET /v1/pricing` and the `/topup` page all read it; there were three copies before. The site reads it at
  build time (`apps/web/src/lib/code-facts.ts`), so a new amount needs a site build as well as an API deploy.
- €25 is still selected first. Offers, limits and legal text are unchanged.
- `/topup`: the introduction mentions automatic top-up, the option has its own heading, and the Auto top-up
  card has a "Set up auto top-up" button when it is off. The button moves to the checkbox and ticks nothing.
  It highlights the option for two seconds, because a tap shows no focus ring.
- Automatic top-up is limited to €1,000 per charge. Above that the page now says so in euros before sending.
- With `TOPUP_OFFERS_LIVE` at 0 the tests still pass: the API test sets the switch itself, and the browser
  tests skip only the offer steps. They read the switch from the source, so a build that lost the offers fails.

After the deploy: open `/topup` with a key, choose €250 and €500, and check that the bonus line reads
€25.00 and €75.00.
