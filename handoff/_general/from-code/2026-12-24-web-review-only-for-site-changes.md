# The website's live review runs only when the website changed

The live build and screenshot review took a median of 304 s in every code run of
the `web` job, and cannot fail it. It now runs only when `apps/web/`, `design/`
or `ci.yml` changed. Of the code pull request runs of 18 to 24 December, about a
fifth touched the site.

What is given up: a pull request that changes only `manifests/` or `apps/api`
can still change a page's text, and no longer gets screenshots of it. The
blocking tests, type check, preview build (which reads the manifests) and
browser tests still run every time.
