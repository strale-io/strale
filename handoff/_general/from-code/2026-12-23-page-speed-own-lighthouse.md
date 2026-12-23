Intent: page-speed-test measures pages with our own Lighthouse run instead of Google's PageSpeed service, so the measurement is our own. The tool stays on sale throughout.

**Design.** Lighthouse 13.9.1 (Apache-2.0) runs in a child process of the API (`apps/api/src/capabilities/lib/lighthouse/`) and drives the existing Browserless service over its WebSocket. No new vendor, service or fixed cost. Not chosen: the browser service's own `/stats` endpoint (Lighthouse 9.6.8; a heavy test page took 59.9 s against our 50 s budget), and Chromium inside the API image (page code on the API machine).

**Bounds.**
- Four measurements at a time per API process, at most three of them for one caller; four calls may wait, at most two per caller. Four places and not a longer time budget: three calls at the same moment, which one customer may well send, all start at once, and most clients stop waiting after 60 s anyway.
- Every page gets the same 20 s to load, however long the call waited. A run only starts with 37 s left (3 s to start, 20 s to load, 14 s to score); a call that cannot have that is refused as busy, unbilled, at once or when its spare time is gone.
- A page still loading after the 20 s is not scored or billed. A page that has loaded but keeps making requests is scored, with Lighthouse's own warning.
- Time budget 50 s on /v1/do (unchanged) and now also 50 s on x402; under 40 s is refused before anything starts. One deadline kills the child and its browser session. 512 MB heap for the child.
- Per page: 500 hosts, 20 redirects, addresses up to 8 KB.

**Memory.** Read from Railway's metrics on 2026-12-23: the API's container may use 24 GB and peaked at 1.93 GB over seven days. A child has reached 818 MB in review, so four use about 3.3 GB on top.

**To go back.** Revert the pull request's one merge commit. `PAGESPEED_API_KEY` stays in Railway for that; nothing reads it now.

**After deploy.** Check `/health` for the commit, then:
1. Call page-speed-test once on a light page and once on a heavy one, mobile and desktop. Note the time, `measurement` (Lighthouse 13.9.1, Chrome 121) and any `measurement.warnings`. Expect about 10 to 20 s for a light page and 30 to 40 s for a heavy one.
2. Make three calls at the same moment with one key. All three must answer. Only a stand-in worker has been tried with three at once, not three real browsers.
3. Read `capabilities.avg_latency_ms` for page-speed-test. At or below 10,000, `/v1/do` answers in the same request and batch accepts the tool. Above it, wallet calls get a 202 and must poll, and batch refuses the tool. `docs/project/STATE.md` gives 8,000, far below the real 10 to 40 s. Keep it at or below 10,000 unless we want polling. The pending operator action OA-20260830-ROUTING-LATENCY-438 would raise it to 20,000 because of a 15 s limit on synchronous calls that the code no longer has: reconsider it before anyone runs it.
4. Read the capability row: description, data source and seven limitations describe the Lighthouse run and no longer name Google. `cost_class`, `quota_window`, `data_source_type` and `maintenance_class` in the database keep their old values, because the boot sync does not cover them.
5. Read the next known_answer test. It measures google.com and wants a score above 50; the result with our browser is not known. If it fails, choose a better test page (a migration); do not lower the number.
6. Watch for a week: `lighthouse-worker-stopped` and `lighthouse-run-failed` log lines, timeouts, "busy" failures, and the API's memory (each child used 180 to 400 MB here).
7. Refresh `packages/strale-capabilities/capabilities.json`, a snapshot of the live catalogue that still names the old source.
8. When the new way has proved itself, delete `PAGESPEED_API_KEY` from Railway and its row in `config/env-manifest.yaml`.

**What a visited site sees.** The user agent `Mozilla/5.0 (compatible; StraleBot/1.0; +https://strale.io)`, with ` Mobile` added for a phone test, and no client hints. Lighthouse's own emulation is switched off because it names a Google Chrome on a phone or a Mac.

**Known limits.**
- A site that recognises phones by a device name, not by the word "Mobile" or the screen size, may send its desktop page to a phone test.
- The browser service runs in the Netherlands and the API in the US, so Lighthouse steers the browser across the Atlantic. With 48 ms added each way locally, a light page took 17 s instead of 9 s and a heavy one 36 s instead of 30 s. If production is slower than that, move the browser service or the API closer together before touching the time limits. The `measurement.location` text is fixed in the code; change it if the service moves.
- The page's own requests are judged one by one. Windows and shared workers it opens are closed. Connections outside its own loading (WebSockets, workers, a window before it closes) are limited by the browser's own address rules, not judged one by one.
- Scores move with the load on the measuring machine, so they are not comparable one to one with earlier results.
- Source maps are not fetched, so an audit names the script, not its source file.

Receipts in `archive/receipts/`: `2026-12-23-test-run-page-speed-own-lighthouse-before.json` (the new tests against the old code: 19 of 24 fail), `2026-12-23-test-run-page-speed-own-lighthouse.json` (after the first version) and `2026-12-23-test-run-page-speed-bundle-migration.json` (run alone; in a larger batch on the busy machine 13 of its tests ran past their 10-second limit). `2026-12-23-test-run-page-speed-own-lighthouse-final.json` covers the version that went to the first review: the new tests and the shared rules for user agents, refusal texts, body reads and frozen descriptions. After the first review: `2026-12-23-test-run-page-speed-own-lighthouse-r2-before.json` (the new tests against the reviewed code: 14 of 65 fail) and `2026-12-23-test-run-page-speed-own-lighthouse-r2.json` (all pass); `2026-12-23-test-run-page-speed-own-lighthouse-r2-final.json` adds the shared rules again.
