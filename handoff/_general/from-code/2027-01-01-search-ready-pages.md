Intent: make every tool, bundled-check and country page say what it does in the words a buyer searches with, and give search engines structured data that matches the page.

- Titles and headings: `apps/web/src/content/search-titles.ts` (one line per tool and bundle), used by `apps/web/src/lib/search-text.ts`. The hand-written pages in `tool-pages.ts` keep their titles. Every tool on sale and every bundle needs a line, a title or `null` to keep the plain name; the test fails for a new one without. No title is made from a description, because that can drop a limit.
- `test/search-text.test.ts` checks that each title is unique, longer than the tool's name, and uses only words from the tool's own record.
- Screening, ownership, insolvency and regulation tools and bundles are recognised from their own data (`src/lib/regulated.ts`) and decided one by one in `src/content/search-titles-compliance.ts`. `null` there means the page keeps its plain name until a title is approved; the test fails for a new one without an entry. Their proposed titles are in a separate pull request on top of this one.
- `iban-to-bank` no longer promises a branch, which the tool never returns. The startup text sync publishes the new description, so there is no startup block for it. `email-reputation-score` now says that a higher score is safer, by the same route.
- The descriptions of the bundles `payment-validate` and `sepa-readiness` still say "bank identification", which no step does. Bundle texts reach the database only through a startup block, so that is a separate change.
- `test-built/search-pages.test.ts` reads the built pages: one heading, price in the structured data equal to the price shown, breadcrumbs equal to the visible ones, at least two links in to every tool page and guide.
- Related tools: `apps/web/src/lib/related.ts`. Tool pages also list the guides that use the tool.
- Guides that were titled "How do I …?" have new titles; their addresses are the same.
- The sitemap has no last-changed dates on purpose: pages mix catalogue data, prices and shared templates, and the site is rebuilt daily, so no honest single date exists.
