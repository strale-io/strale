Intent: page-speed-test measures pages with our own Lighthouse run instead of Google's PageSpeed service, whose terms do not suit reselling results. The tool stays on sale throughout.

**Design.** Lighthouse 13.9.1 (Apache-2.0) runs in a child process of the API (`apps/api/src/capabilities/lib/lighthouse/`) and drives the existing Browserless service over its WebSocket. No new vendor, service or fixed cost. Not chosen: the browser service's own `/stats` endpoint (Lighthouse 9.6.8; a heavy test page took 59.9 s against our 50 s budget), and Chromium inside the API image (page code on the API machine).

**Bounds.** Two measurements at a time per API process and four waiting; 512 MB heap for the child; one deadline that kills the child and with it the browser session. Time budget: 50 s on /v1/do (unchanged) and now also 50 s on x402. A call that runs out of time or slots fails and is not billed.

**To go back.** Revert the pull request's one merge commit. `PAGESPEED_API_KEY` stays in Railway for that; nothing reads it now.

**After deploy.** Check `/health` for the commit, then:
1. Call page-speed-test once on a light page and once on a heavy one, mobile and desktop. Note the time, `measurement` (Lighthouse 13.9.1, Chrome 121) and any `measurement.warnings`. Expect about 15 to 25 s for a light page and 45 s for a heavy one.
2. Read the capability row: description, data source and seven limitations describe the Lighthouse run and no longer name Google. `cost_class`, `quota_window`, `data_source_type` and `maintenance_class` in the database keep their old values, because the boot sync does not cover them.
3. Read the next known_answer test. It measures google.com and wants a score above 50; the result with our browser is not known. If it fails, choose a better test page (a migration); do not lower the number.
4. Watch for a week: `lighthouse-worker-stopped` and `lighthouse-run-failed` log lines, timeouts, "busy" failures, and the API's memory (each child used about 180 to 220 MB).
5. Refresh `packages/strale-capabilities/capabilities.json`, a snapshot of the live catalogue that still names the old source.
6. When the new way has proved itself, delete `PAGESPEED_API_KEY` from Railway and its row in `config/env-manifest.yaml`.

**What a visited site sees.** The user agent `Mozilla/5.0 (compatible; StraleBot/1.0; +https://strale.io)`, with ` Mobile` added for a phone test, and no client hints. Lighthouse's own emulation is switched off because it names a Google Chrome on a phone or a Mac.

**Known limits.**
- A site that recognises phones by a device name, not by the word "Mobile" or the screen size, may send its desktop page to a phone test.
- The browser service runs in the Netherlands and the API in the US, so Lighthouse steers the browser across the Atlantic. With 48 ms added each way locally, a light page took 23 s instead of 14 s and a heavy one 44 s, with similar scores. If production is slower than that, move the browser service or the API closer together before touching the time limits. The `measurement.location` text is fixed in the code; change it if the service moves.
- The per-request address check sees HTTP requests. A WebSocket a page opens, or a request from a service worker, is covered only for `localhost` and `*.internal` names, not for a private IP address written out.
- Scores move with the load on the measuring machine, so they are not comparable one to one with earlier results.
- Source maps are not fetched, so an audit names the script, not its source file.

**Open question for the founder.** The browser service runs the unmodified Browserless v1 image, which is offered under GPL-3.0 or a commercial licence, and its README asks closed-source commercial users to buy the latter. About 40 tools already depend on it; this change adds one.

Receipts in `archive/receipts/`: `2026-12-23-test-run-page-speed-own-lighthouse-before.json` (the new tests against the old code: 19 of 24 fail), `2026-12-23-test-run-page-speed-own-lighthouse.json` (after the first version) and `2026-12-23-test-run-page-speed-bundle-migration.json` (run alone; in a larger batch on the busy machine 13 of its tests ran past their 10-second limit). `2026-12-23-test-run-page-speed-own-lighthouse-final.json` covers the final code: the new tests and the shared rules for user agents, refusal texts, body reads and frozen descriptions.
