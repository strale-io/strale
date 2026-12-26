Intent: stop the website build waiting minutes on one limitations request per tool and per bundle.

Branch `perf/limitations-batch`.

- New public reads: `GET /v1/public/ops/limitations/batch?slugs=` (tools) and
  `/limitations/batch/solutions?slugs=` (bundles), 1 to 100 slugs, same content and same withdrawn-tool
  pruning as the one-slug routes. The existing public-ops allow-list patterns already admit both paths, so
  they need a security review even though no pattern changed.
- `apps/web/src/lib/load-live.ts` uses them. A requested slug missing from an answer fails the build.
  Where the API has no batch route yet (404) it reads slug by slug, so API and site can deploy in any order.
- Against a local stand-in with 304 tools and 94 bundles, data loading went from 261 s to 5 s. The real
  build time is not yet measured.

After the deploy: request both batch paths for a known slug, then check the next website build log for the
time of `_redirects` (about 250 s before).
