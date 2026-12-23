Intent: stop strale.io showing the old page and price of a tool that is no longer on sale, and stop a short API restart from failing the website build.

**Problem 1.** When a page disappears from the build, Cloudflare Pages keeps answering its address from its own cache for up to a week. On 2026-12-23 `/tools/public-holiday-lookup` still answered 200 with the old page, while the same address with `?x=1` answered 404.

**Fix.** The build now writes `_redirects` with one 302 for every tool and bundled check that is not on sale: tools go to `/tools`, bundles to `/tools#bundled`. Cloudflare documents that redirects are followed whether or not a file matches the address (https://developers.cloudflare.com/pages/configuration/redirects/, read 2026-12-23), and its published server code looks at redirects before the week-long cache.

- Tools: every file in `manifests/` minus the live catalogue. Bundles: the definitions in `apps/api/src/db` minus the live list. Seven bundles exist only in the database, so they are named in `src/lib/off-sale.ts`; the build prints a warning if another one appears.
- A slug with a page is never redirected. When a tool returns, the next build drops its rule.
- The generated rules go first in the file. Exact rules placed after `/audit/*` count towards Cloudflare's limit of 100, and anything past the limit is dropped without failing the deploy.

**Problem 2.** The build tried each request four times. On a server error it waited six seconds in total, less than an API restart. It now keeps trying for up to five minutes, follows `Retry-After` in both forms (a date used to be misread as no wait), and treats the hosting platform's own 404 during a restart as temporary. It logs every retry. It still fails when the API stays down, and now also when the bundle list or the x402 price list comes back empty. The Pages build of b98db54c failed at 13:29 UTC; its log was not read, so the restart is the likely cause, not a proven one.

**Next**
1. After merge, wait for the Pages build and check `https://strale.io/tools/public-holiday-lookup` without a query: it must answer 302 to `/tools`. Only this shows that the rule beats the cached copy in production.
2. When the crypto tools pull request (1290) is deployed, run `web-daily-rebuild.yml` by hand. Its tools then redirect without further changes.

Receipt: `archive/receipts/2026-12-23-test-run-web-off-sale-redirects.json` (tests before and after, and the answers of Cloudflare's local Pages server).
