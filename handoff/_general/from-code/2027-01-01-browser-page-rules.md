Intent: one set of page-loading rules for all browser tools, kept in one place.

- **Where:** `apps/api/src/lib/browserless-launch.ts` builds every address of the browser service, with the rules in it. The
  address ranges come from `lib/blocked-networks.ts`, which `url-validator.ts` uses too. `landing-page-roast` built its own
  address and now uses the shared one.
- **A new route:** `browserlessFetch` refuses an address that was not built there, and `browser-page-rules.test.ts` fails on a
  source file that goes around it.
- **Full headless mode:** the rules need `headless=new`. Ordinary pages come out the same; a call takes a little longer to
  start the browser, and a page that loads from very many hosts can take a second or two more.
- **Errors:** a host Chrome cannot look up now reads `ERR_PROXY_CONNECTION_FAILED`. It gets the same message as before.
- `railway-config.md` says how the service reads its flags, and what to check before changing the image.

Left: after the deploy, render one ordinary page with each browser tool and look at the service's memory for a day.
