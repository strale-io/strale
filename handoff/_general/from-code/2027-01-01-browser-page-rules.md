Intent: one set of page-loading rules for all browser tools, kept in one place.

- **Where:** `apps/api/src/lib/browserless-launch.ts` builds every address of the browser service, with the rules in it. The
  address ranges come from `lib/blocked-networks.ts`, which `url-validator.ts` uses too. `landing-page-roast` built its own
  address and now uses the shared one.
- **What they do:** the browser applies them to a page's requests, redirects and sockets. After rendering, the screenshot, PDF,
  page-reading and landing page tools look at the address the page came from, and once more at the page's own host.
- **A new route:** `browserlessFetch` refuses an address that is not exactly as built there. `browser-page-rules.test.ts` fails
  on a source file that uses the service's address in another way, plain `fetch` included. It reads one file at a time.
- **IPv6:** a page whose address is a written-out IPv6 address (`http://[2001:db8::1]/`) is refused by every browser tool, public
  ones included. Names with an IPv6 address work.
- **Full headless mode:** the rules need `headless=new`. Ordinary pages come out the same; a call takes a little longer to
  start the browser, and a page that loads from very many hosts can take a second or two more.
- **Errors:** a host Chrome cannot look up, or that the rules refuse, now reads `ERR_PROXY_CONNECTION_FAILED`, with the caller's
  address in it also when a redirect failed. The message says so: the page's address, or one it redirects to, does not
  resolve or is one we do not open. `html-to-pdf` and `url-to-markdown` give that sentence too, whole.
- `railway-config.md` says how the service reads its flags, and what to check before changing the image.

Left: after the deploy, render one ordinary page with each browser tool and look at the service's memory for a day.
