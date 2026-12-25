Intent: stop `GET /v1/capabilities` reading the whole transaction history on every request.

## What lands
- The built list is kept in memory per server process (`routes/capabilities.ts`). For 60 seconds it is served as is. From 60 seconds a request is still answered from it and starts one shared rebuild. From 120 seconds requests wait for the rebuild. The response body is unchanged.
- A failed rebuild is logged as `capability-list-rebuild-failed`, and the kept copy is used until it reaches 120 seconds.
- A rebuild that has not settled after 35 seconds counts as failed, so the next request starts another. Its query is not cancelled.
- A test that seeds rows and then reads the list calls `__resetCapabilityListCacheForTests()` first.

## Known limits
- A tool taken off sale, or a changed price or description, can show in the list for up to two minutes. The detail route and the calls themselves read the database as before.
- No `Cache-Control` or `ETag` header, and no index change. A rebuild still reads every completed transaction.
- `GET /v1/solutions` is not cached.
