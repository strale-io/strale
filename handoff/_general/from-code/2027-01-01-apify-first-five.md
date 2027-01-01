Intent: have five website tools ready to publish in Apify's store the day an account exists there, on a shared base that makes the next ones cheap to add.

- `apify/` is a package of its own, with its own lockfile. It bundles the unchanged checks from `apps/api/src/capabilities/` into tools that run on Apify without our API, a database or a key. `apify/README.md` says how it works and how to add a tool.
- The five: tech stack, links and redirects, page speed, website health, page to Markdown.
- Nothing is published. `apify/PUBLISHING.md` has the steps for the founder: account, terms, naming each Actor, switching automatic builds off, price, and removing Apify's two own events.
- The CI job `apify` also runs when `apps/api/src/lib` or `capabilities` changes, because a new import there could bring the database into a tool.

Seen on the way, not changed:
- `accessibility-audit` takes a light background colour for light text, so its contrast finding can be wrong. The health tool leaves it out.
- `seo-audit` and `robots-txt-parse` drop the port of an address and read the standard port's robots.txt. The health tool takes only ports 80 and 443.
- `robots-txt.ts` loses the reason when a site cannot be reached, so an expired certificate reads as "robots.txt could not be read". The tools look up the real reason themselves.

- Chrome's sandbox stays on in the speed tool where the machine allows it, and the run's log says so where it does not. Whether Apify allows it is not known. Without it, a page that breaks out of Chrome could read the run's access token, which reaches only that run's limited permissions.
- The speed tool's Chrome has one way out, `apify/core/page-proxy.ts`, which opens every connection with the API's own function. Chrome goes without its sandbox only when it ended while starting; a slow start is tried once more with it.
- A spending limit: Apify ends a run that reaches it, so the rows for addresses not started are written in one request. Whether they arrive in time is for the first run on Apify to show; the store texts do not promise them.
- The CI job `apify` is not part of the required `check`, like `packages` and `web`.

Not tried: a build in Docker and a run on Apify itself.
