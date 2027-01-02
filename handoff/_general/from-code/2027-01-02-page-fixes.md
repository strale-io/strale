Intent: fix small faults visitors hit on the website (try-it box, sign-up success card, phones, 404,
company data, two button labels).

- The sign-up page now asks before leaving until the key has been copied. The key is still kept only
  in the page.
- `signup-continuation.browser.test.mjs` needs strale.io to be reachable for its popup; without it
  that one test times out locally.
