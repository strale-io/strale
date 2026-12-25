Intent: a World Bank request that hangs no longer fails the call at once, for `country-trade-data` and `country-economic-indicators`.

- `apps/api/src/lib/world-bank.ts` is the one place both tools ask the World Bank: 3 s per try, body included, at most three tries and 10 s together. A timeout, a dropped connection or a 5xx is tried again. A block (401, 403, 429) or another 4xx is not, and after a 429 the rail does not run the tool again either.
- `country-trade-data` gets both totals and the five earlier years in one request (`A;B?source=2&date=2020:2025`) instead of two or four. Output, year choice and notes are unchanged.
- A country without totals is now refused: uncharged as before, and no longer counted by the circuit breaker.
- An answer with status 200 that is not one (another rejection, another shape, a row for another country or indicator, a figure that is not a number) is a World Bank failure in both tools, never "no data". In `country-trade-data` a second page is one too. `country-economic-indicators` still gives the other indicators, and says for that one that the World Bank API failed.
- `country-economic-indicators` asks once per indicator, however often it is named. The most requests one call can send, the rail's second run included, is 60 (ten indicators) or 30 (the default five); `country-trade-data` 6.
- Both tools now name Strale in the user agent. They sent Node's default before.

## Measured on 2026-12-25 (12 requests)

Eight answered in 0.2 to 0.6 s. One, for North Korea, took 24 s. Three were the tries of one call for North Korea with another year range, each cut off at 3 s; that answer was in their cache about 9 s after the last one was given up. So a slow request is not always bad luck that a new try avoids: their side can be slow for that request until it is cached (for a day). The rail's second run stretches the window to about 21 s, which is why it was kept.

## Open

- **First call for a rarely asked country** can still fail, uncharged. Keeping the last good answer on our side would solve it.
- **country-economic-indicators** sends one request per indicator, five by default. One combined request would lower the chance of a hang, but the "most recent year" rule must be checked for it first.
- **Its "No World Bank data available" error** is still a plain error, not a refusal.
- **The hourly unhandled TimeoutError** in production does not come from these two tools: hanging, unread and cancelled answers were tried against a local server and left nothing unhandled.
- **One manifest limitation is now incomplete**: `country-economic-indicators` says a null value means the World Bank has no observation; it can now also mean its API failed for that indicator. The proposed text is in PR #1386; the manifest was not changed.
- The sale status was not changed.
