# The website builds while a tool is paused (2026-12-27)

- A guide or use case that needs a tool or bundled check that is off sale is left out of the build,
  redirected to its listing with a 302, and returns on the next build after the tool does. A slug that
  does not exist still fails the build. Code: `pausedSlugs` in `apps/web/src/lib/off-sale.ts`.
- The Production watch workflow reads the newest finished Cloudflare Pages build when Pages reports one
  and on its schedule. A failed build opens the issue `[production-watch] website-build`; the next good
  build closes it.
- Next action: none.
