Intent: suggest €250 and €500 top-ups, keep one list of suggested amounts, and make automatic top-up easy to find on `/topup`.

Branch `claude/topup-amounts`.

- `SUGGESTED_TOPUP_CENTS` in `apps/api/src/lib/pricing-constants.ts` is the one list. The wallet route,
  `GET /v1/pricing` and the `/topup` page all read it; there were three copies before. The site reads it at
  build time (`apps/web/src/lib/code-facts.ts`), so a new amount needs a site build as well as an API deploy.
- €25 is still selected first. Offers, limits and legal text are unchanged.
- `/topup`: the introduction mentions automatic top-up, the option has its own heading, and the Auto top-up
  card has a "Set up auto top-up" button when it is off. The button moves to the checkbox and ticks nothing.

After the deploy: open `/topup` with a key, choose €250 and €500, and check that the bonus line reads
€25.00 and €75.00.
