Intent: build one new paid tool, `local-business-search` (€0.05), up to a draft PR. Not merged, not onboarded, not live.

- **What:** a kind of business (or a brand) and a town (or coordinates) in, up to 50 businesses a page out, with address, phone,
  website, social links and, for some, email. Source: Overture Maps places, as in `places-search`. Measurements and licences:
  `docs/research/2027-01-01-local-business-search-measurements.md`.
- **Shared code:** `places-search` keeps its query and answers. Its worker got a second query (`lib/overture-places/rows.ts`).
  The place-name lookup moved from `weather-lookup.ts` to `lib/place-resolver.ts`, otherwise unchanged.
- **Emails** pass only when they are clearly the business's own (`lib/local-business/business-email.ts`). The rest are counted, not shown.
- **The new-tools check changed:** it refused every file that starts a program. One file, `overture-places/client.ts`, may now start
  one program, our own `worker.ts`, and the check reads that worker for hosts too (`OWN_WORKERS` in `scripts/new-tool-upstreams.mjs`).

Waiting for the founder: the personal-data label (proposed: yes; name, address, phone, email), and the launch.

Left for after onboarding: one live search by town name in production (Geoapify has no key outside it), and the time a large city
takes there.
