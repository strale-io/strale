Intent: make every tool, bundled-check and country page say what it does in the words a buyer searches with, and give search engines structured data that matches the page.

- Titles and headings: `apps/web/src/content/search-titles.ts` (one line per tool and bundle), used by `apps/web/src/lib/search-text.ts`. The hand-written pages in `tool-pages.ts` keep their titles. A new tool without a line gets a title from its own description, so nothing has to be added for it to pass.
- `test/search-text.test.ts` checks that each title is unique, longer than the tool's name, and uses only words from the tool's own record. Screening, ownership, insolvency and regulation tools may use only the words of their approved name and description.
- `test-built/search-pages.test.ts` reads the built pages: one heading, price in the structured data equal to the price shown, breadcrumbs equal to the visible ones, at least two links in to every tool page and guide.
- Related tools: `apps/web/src/lib/related.ts`. Tool pages also list the guides that use the tool.
- Guides that were titled "How do I …?" have new titles; their addresses are the same.
- The sitemap has no last-changed dates on purpose: pages mix catalogue data, prices and shared templates, and the site is rebuilt daily, so no honest single date exists.
