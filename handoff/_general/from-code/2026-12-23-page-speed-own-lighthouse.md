Intent: page-speed-test measures pages with our own Lighthouse run instead of Google's PageSpeed service, so the measurement is our own. The tool stays on sale throughout.

**Design.** Lighthouse 13.9.1 (Apache-2.0) runs in a child process of the API (`apps/api/src/capabilities/lib/lighthouse/`) and drives the existing Browserless service over its WebSocket. No new vendor, service or fixed cost. Not chosen: the browser service's own `/stats` endpoint (Lighthouse 9.6.8; a heavy test page took 59.9 s against our 50 s budget), and Chromium inside the API image (page code on the API machine).

**Bounds.**
- Four measurements at a time per API process, at most three of them for one caller; four calls may wait, at most two per caller. Four places and not a longer time budget: three calls at the same moment, which one customer may well send, all start at once, and most clients stop waiting after 60 s anyway.
- Every page gets the same 10 s to load, however long the call waited. A run only starts with 37 s left (8 s to set up, 10 s to load, 19 s to read and score); a call that cannot have that is refused as busy, unbilled, at once or when its spare time is gone.
- When the 10 s end the page is stopped: no more requests, and its own scripts no longer run. It is then scored, with Lighthouse's own "may be incomplete" warning. Only a page whose first view had not arrived is refused, unbilled.
- The elements a finding names are counted, not described. Describing them took a trip across the Atlantic each, and nothing we return used the descriptions.
- Time budget 50 s on /v1/do (unchanged) and now also 50 s on x402; under 40 s is refused before anything starts. One deadline kills the child and its browser session. 512 MB heap for the child.
- Per page: 500 hosts, 20 redirects, addresses up to 8 KB.
- Batch: three of these at a time (what one caller may have running), and at most 6 pages, or 3 when `timeout_seconds` is above 50. A longer batch is refused with a clear 400 before anything is held or counted.

**What counts against the tool.** A page that uses up the time or the child's memory does not, and neither does a page still loading. These do: the browser service cannot be reached or drops the connection, the child does not start or dies another way, the time runs out before the page was even asked for, and a run that measured nothing. So congestion on the shared browser service caused by other tools can suspend this one, after three calls in a row that got no browser in time (`browser_no_start` in `engine.ts`).

**Changed for another tool.** A batch without `timeout_seconds` now uses each tool's own default. That also moves `us-company-data-cobalt` from 30 to 60 s. Its minimum is 40 s, so such a batch was always refused before. No other tool has a longer default.

**Memory.** Read from Railway's metrics on 2026-12-23: the API's container may use 24 GB and peaked at 1.93 GB over seven days. A child has reached 818 MB in review, so four use about 3.3 GB on top.

**To go back.** Revert the pull request's one merge commit. `PAGESPEED_API_KEY` stays in Railway for that; nothing reads it now.

**After deploy.** Check `/health` for the commit, then:
1. Call page-speed-test once on a light page, mobile and desktop. Note the time and `measurement` (Lighthouse 13.9.1, Chrome 121). Expect 10 to 20 s.
2. Right after the deploy, time these five one at a time with the default 50 s: stripe.com, www.ikea.com/se/sv/, www.theverge.com, www.bbc.com/news, edition.cnn.com. Expect 25 to 45 s, a score, and usually the "may be incomplete" warning. **Revert if two or more of the five get no score on two tries each, or if three or more take over 45 s.**
3. Make three calls at the same moment with one key. All three must answer. Only a stand-in worker has been tried with three at once, not three real browsers.
4. Read `capabilities.avg_latency_ms` for page-speed-test. At or below 10,000, `/v1/do` answers in the same request and batch accepts the tool. Above it, wallet calls get a 202 and must poll, and batch refuses the tool. `docs/project/STATE.md` gives 8,000, far below the real 10 to 40 s. Keep it at or below 10,000 unless we want polling. **The pending operator action OA-20260830-ROUTING-LATENCY-438 must not be run as written.** Its 20,000 would turn wallet calls into polling and make batch refuse the tool, and the 15 s limit it was written for is no longer in the code.
5. Read the capability row: description, data source and seven limitations describe the Lighthouse run and no longer name Google. `cost_class`, `quota_window`, `data_source_type` and `maintenance_class` in the database keep their old values, because the boot sync does not cover them.
6. Read the next known_answer test. It measures google.com and wants a score above 50; the result with our browser is not known. If it fails, choose a better test page (a migration); do not lower the number.
7. Watch for a week: `lighthouse-worker-stopped` and `lighthouse-run-failed` log lines, timeouts, "busy" failures, and the API's memory (each child used 180 to 400 MB here).
8. At the next package release, regenerate `packages/strale-capabilities/capabilities.json`: line 1905 still names Google PageSpeed.
9. When the new way has proved itself, delete `PAGESPEED_API_KEY` from Railway and its row in `config/env-manifest.yaml`.

**What a visited site sees.** The user agent `Mozilla/5.0 (compatible; StraleBot/1.0; +https://strale.io)`, with ` Mobile` added for a phone test, and no client hints. Lighthouse's own emulation is switched off because it names a Google Chrome on a phone or a Mac.

**Known limits.**
- A site that recognises phones by a device name, not by the word "Mobile" or the screen size, may send its desktop page to a phone test.
- The browser service runs in the Netherlands and the API in the US, so Lighthouse steers the browser across the Atlantic. Times are in the table below. If production is slower than that, move the browser service or the API closer together before touching the time limits. The `measurement.location` text is fixed in the code; change it if the service moves.
- Requests made by the page, its frames and its web workers are checked; WebSocket connections and service workers are not. Network limits on the browser service itself are a separate follow-up.
- `timeout_seconds` 30, which was enough before, is now refused, and 40 leaves about 1.5 s for the first look at the page. Both messages say to send 50 to 60 or leave it out.
- Repeated pages that never finish, sent by several callers, get no special limit. A run is capped at about 48 s, far fewer pages go unfinished now, and a penalty would make a customer's own batch refuse its items.
- Now and then Chrome drops the page's start from its own recording. Nothing can be measured then, so the call fails unbilled, and it counts against the tool. Seen on stripe.com only, 3 times in 21 runs with distance added on the busy machine. Look for `NO_NAVSTART` in the logs.
- Scores move with the load on the measuring machine, so they are not comparable one to one with earlier results.
- Source maps are not fetched, so an audit names the script, not its source file.

**Times on heavy pages.**

| Page | Reviewed version, 20 s wait | Now | Now, 48 ms added each way |
|---|---|---|---|
| stripe.com | 47.3 s | 27.2 s | 30.3 s |
| www.ikea.com/se/sv/ | 45.4 s | 25.4 s | 36.1 and 41.2 s |
| www.theverge.com | 43.1 s | 23.3 s | 38.7 s |
| www.bbc.com/news | 38.8 s | 29.0 s | 40.7 s |
| edition.cnn.com | failed twice (40.2 and 48.5 s) | 36.3 s | 40.4 and 46.1 s |

One page at a time through a local Chrome on a busy 4-core machine, load 10 to 11 for "Now" and 8 to 12 with distance; about 2 s of each is the test script starting. All were scored. An earlier round with distance at load 10 to 16 was worse: ikea and cnn ran out of time and stripe hit the missing start described above. The reviewed version with distance added was not timed in full, but describing elements alone took it past the limit on stripe, ikea and cnn.

Receipts in `archive/receipts/`: `2026-12-23-test-run-page-speed-own-lighthouse-before.json` (the new tests against the old code: 19 of 24 fail), `2026-12-23-test-run-page-speed-own-lighthouse.json` (after the first version) and `2026-12-23-test-run-page-speed-bundle-migration.json` (run alone; in a larger batch on the busy machine 13 of its tests ran past their 10-second limit). `2026-12-23-test-run-page-speed-own-lighthouse-final.json` covers the version that went to the first review: the new tests and the shared rules for user agents, refusal texts, body reads and frozen descriptions. After the first review: `2026-12-23-test-run-page-speed-own-lighthouse-r2-before.json` (the new tests against the reviewed code: 14 of 65 fail) and `2026-12-23-test-run-page-speed-own-lighthouse-r2.json` (all pass); `2026-12-23-test-run-page-speed-own-lighthouse-r2-final.json` adds the shared rules again. After the second review: `2026-12-23-test-run-page-speed-own-lighthouse-r3-before.json` (the new tests against the reviewed code: 25 of 82 fail) and `2026-12-23-test-run-page-speed-own-lighthouse-r3.json` (191 pass across 11 files). After the third review: `2026-12-24-test-run-page-speed-own-lighthouse-r4-before.json` (4 of 62 fail) and `2026-12-24-test-run-page-speed-own-lighthouse-r4.json` (374 pass across 10 files).
