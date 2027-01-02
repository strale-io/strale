Intent: build one new paid tool, `local-business-search` (€0.05), up to a draft PR. Not merged, not onboarded, not live.

- **What:** a kind of business (or a brand) and a town (or coordinates) in, up to 50 businesses a page out, with address, phone,
  website, social links and, for some, email. Source: Overture Maps places, as in `places-search`. Measurements and licences:
  `docs/research/2027-01-01-local-business-search-measurements.md`.
- **Shared code:** `places-search` keeps its query and answers. Its worker file got a second query (`lib/overture-places/rows.ts`),
  which runs in a process and a queue of its own, so neither tool waits for the other.
  The place-name lookup moved from `weather-lookup.ts` to `lib/place-resolver.ts`, otherwise unchanged.
- **Emails** pass only when they are a general mailbox (info@) or spell the business's own name with its trade (`lib/local-business/business-email.ts`).
  The rest are counted, not shown. What remains: a business named after its owner can have the owner's name in its address.
- **The new-tools check changed:** it refused every file that starts a program. One small file, `overture-places/start-worker.ts`, may now
  start our own `worker.ts`, as long as its text is exactly the one a reviewer read (a hash in `OWN_WORKERS`,
  `scripts/new-tool-upstreams.mjs`). The check reads that worker for hosts too.

Approved by the founder on 2 January 2027 (DEC-20270102-E): the launch and the personal-data label (name, address, phone, email; the
phones and addresses of one-person firms are returned, and an email can spell the name of a firm named after its owner).

With the launch: name its 50-second default beside the other tools' in `apps/web/src/pages/docs/index.astro`.

Left for after onboarding: one live search by town name in production (Geoapify has no key outside it), and the time a large city
takes there.
