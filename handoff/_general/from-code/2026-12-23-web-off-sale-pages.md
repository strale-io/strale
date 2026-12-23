Intent: stop strale.io showing the old page and price of a tool that is no longer on sale, and stop a short API restart from failing the website build.

**Problem 1.** When a page disappears from the build, Cloudflare Pages keeps answering its address from its own cache for up to a week. On 2026-12-23 `/tools/public-holiday-lookup` still answered 200 with the old page, while the same address with `?x=1` answered 404.

**Fix.** The build now writes `_redirects` with one 302 for every tool and bundled check that is not on sale: tools go to `/tools`, bundles to `/tools#bundled`. Cloudflare documents that redirects are followed whether or not a file matches the address (https://developers.cloudflare.com/pages/configuration/redirects/, read 2026-12-23), and its published server code looks at redirects before the week-long cache.

- Tools: every file in `manifests/` minus the live catalogue. Bundles: the definitions in `apps/api/src/db` minus the live list. Seven bundles exist only in the database, so they are named in `src/lib/off-sale.ts`; the build prints a warning if another one appears.
- A slug with a page is never redirected. When a tool returns, the next build drops its rule.
- The generated rules go first in the file. Exact rules placed after `/audit/*` count towards Cloudflare's limit of 100, and anything past the limit is dropped without failing the deploy.

**Problem 2.** The build tried each request four times. On a server error it waited six seconds in total, less than an API restart. It now keeps trying for up to five minutes per request, follows `Retry-After` in both forms (a date used to be misread as no wait), and treats the hosting platform's own 404 during a restart as temporary. It logs every retry. It still fails when the API stays down. A tool, bundle or x402 list that comes back empty is tried again in the same way, because the API can answer that just after a restart. So is a tool or bundle list that is more than 5% (at least 5) away from the count in the platform facts: every tool missing from the list would otherwise lose its page and be redirected. If it does not pass, the build fails. Not caught: an x402 list that is incomplete but not empty, since the facts hold no count for it. The Pages build of b98db54c failed at 13:29 UTC; its log was not read, so the restart is the likely cause, not a proven one.

**Next**
1. After merge, wait for the Pages build and check `https://strale.io/tools/public-holiday-lookup` without a query: it must answer 302 to `/tools`. Only this shows that the rule beats the cached copy in production.
2. The three crypto tools and the bundle from pull request 1290 are already in the generated rules (98 in the live build of 16:14 UTC), so they need no further change.

Receipt: `archive/receipts/2026-12-23-test-run-web-off-sale-redirects.json` (tests before and after, and the answers of Cloudflare's local Pages server) and `archive/receipts/2026-12-23-test-run-web-loader-count-check.json` (the waits, empty lists and count check).
