Intent: let the /tools search find tools from plain phrases, plurals and small typos.

- The page runs the API's keyword engine (`apps/api/src/lib/search/keyword.ts`) in the browser, so a
  change to that engine also changes the site. Nothing typed is sent.
- Only the preview data (no search tags for most tools) was used in the browser test; ranking on live
  data was checked outside it.
