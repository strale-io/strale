Intent: an agent or a person who guesses an address ends up in the right place.

- Website: guessed addresses in `apps/web/public/_redirects` now 301 to the page that answers
  them. `/status`, `/blog` and `/changelog` stay 404: the site has no page that answers them.
  New exact rules go above `/audit/*`, or Cloudflare Pages counts them as dynamic (limit 100).
- API: the 404 for an unknown route names the docs and the tool list, with a hint from
  `apps/api/src/lib/route-hints.ts`. `GET /v1/capabilities/<typo>` offers the closest listed slugs.
