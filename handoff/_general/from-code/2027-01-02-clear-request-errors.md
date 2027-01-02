Intent: a call that is written wrong is refused with the reason, before anything runs or is charged.

- `apps/api/src/lib/do/request-body.ts` reads the body for `POST /v1/do` and `POST /v1/solutions/{slug}/execute`. It refuses broken JSON, a wrong type in `inputs`, `task`, `capability_slug` or `dry_run`, and misspellings of `dry_run` and `max_price_cents`. Other unknown fields are still ignored, and `null` still counts as left out.
- The solutions route now honours `dry_run: true`. Before, it ignored it, ran the bundle and charged.
- The 402 price quote has one added field, `api_key_note`, when the Authorization header was empty or a placeholder. How headers are read, and who gets in, did not change.

Seen on the way, not changed:
- `POST /v1/do/batch` still takes `dry_run: "true"` as no dry run.
- A real key in the wrong form (`bearer` in lower case, no `Bearer`, `x-api-key`) still gets the price quote. Refusing it touches sign-in, so it is the founder's decision.
- The misspelling patterns are the same as in `packages/mcp-server`, which cannot share code with the API.
