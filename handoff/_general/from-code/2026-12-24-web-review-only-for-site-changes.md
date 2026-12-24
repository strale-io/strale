# The website's live review runs only when the website changed

The live build and screenshot review took a median of 304 s in every code run of
the `web` job, and cannot fail it. It renders the deployed API's data, so a pull
request that leaves `apps/web/` and `design/` alone cannot change its result. In
18 to 24 December, 518 of 657 code runs on pull requests were of that kind. The
blocking tests, type check, preview build and browser tests still run every time.
