Intent: AI agents can read every public page of strale.io as plain Markdown.

# Markdown versions of the website's pages (31 December 2026)

- Each public page gets a file at its address plus `.md` (homepage `/index.md`), written after the build from the built page itself. How it works, and how to leave a block out: `apps/web/README.md`, "Markdown versions".
- A request for a normal address with `Accept: text/markdown` still gets the HTML page. A Pages Function was not used: every page view would count against the free plan's 100,000 requests a day for the whole account, `_redirects` and `_headers` do not apply to what a Function serves, and there is no preview deployment to try it on.
- Open: two free URL rewrite rules in the Cloudflare dashboard would add it without code. The exact rules are in the README. They have not been tried; someone with dashboard access has to add them and run the check named there.
- After the deploy: check that `https://strale.io/pricing.md` answers `text/markdown; charset=utf-8` with `X-Robots-Tag: noindex`.
