# Fetch access rules: review of 2026-12-21

Why: blocked calls are the biggest single cause of failed paid calls (376 of
1,037 failures in the last 7 days, DEC-20261220-B layer 1). Before changing any
rule, this lists every rule that stops a call, what it is for, and whether it is
stricter than the decision behind it. Written from the code, not from
production data: no session can read the production database yet. The failure
digest (below) is what will show how much each rule really costs.

## Needs Petter

Nothing needs a decision today. Two things could, if the digest shows they
matter. Neither is worth changing on a guess.

1. **Stopping at robots.txt on a page the customer names.** This is written into
   DEC-20261023-A, so relaxing it is Petter's call. *Trade-off:* a lot of
   customers name sites whose robots.txt says no to bots, and each one is a
   failed call; but ignoring robots.txt is the thing that most turns Strale
   from "an agent fetching one page" into "a scraper" in a site owner's or a
   court's eyes. *Recommendation:* keep. Ask again only if the digest shows
   robots refusals are a large share of blocked calls, and then ask for a
   narrower rule (for example, the customer confirms they own the site), not
   for ignoring robots.txt.
2. **Stopping at a 401/403/429 or a bot-check page.** Same decision, same
   answer: it is the never lane (getting around a block). *Recommendation:*
   keep. The honest fix for the customer is the message that says what to do
   instead, not a way around the block. The 375-odd blocked calls a week are
   mostly the rules working; what was ours was the counting (see below).

## What changed in this PR

- Blocked calls are now two classes, so the digest and the dashboards can tell
  them apart: `target_blocked` (the site said no: 401/403/407/429, a bot-check
  page, robots.txt) and `policy_blocked` (our own rules said no: the terms
  blocklist). Neither is billed, neither counts against a tool's health.
- `url-to-text` and `image-to-text` now report a site's 403/429 as the site's
  block. Before, `url-to-text` called it a bad address.
- robots.txt gets one plain retry when it errors or does not answer (below).

## The rules

"Stricter?" means stricter than the decision it comes from requires.

| Rule | Where | Decision | Protects against | Stricter? | Recommendation |
|---|---|---|---|---|---|
| robots.txt honoured on every page fetch; matched with the `StraleBot` token | `lib/robots-txt.ts`, called from `safe-fetch` and the web executors | DEC-20261023-A (allowed lane: "stops at blocks, honest user agent") | Fetching what a site owner has asked bots not to | No: it is the rule | **Keep** |
| robots.txt unreachable (5xx or no answer) refuses the page | `lib/robots-txt.ts` | RFC 9309 §2.3.1.4; DEC-20261023-A | Reading a site that may be disallowing everything | RFC says refuse; retrying once is allowed | **Loosen, done:** one retry after 300 ms before ruling it unreachable; still refuses if the second try fails. A single dropped request no longer refuses a customer's page for 5 minutes. |
| robots.txt 4xx means "no rules, allowed" | `lib/robots-txt.ts` | RFC 9309 §2.3.1.3 | n/a | No | Keep |
| Stop at 401/403/407/429 and bot-check pages | `lib/site-access.ts` (`assertNotBlockStatus`), `lib/safe-fetch.ts` | DEC-20261023-A never lane (getting around blocks) | Circumventing a site's access control | No | **Keep** (escalation item 2). Only the counting was ours. |
| Honest user agent `StraleBot/1.0 (+https://strale.dev)` | `lib/site-access.ts`, set in `safe-fetch` | DEC-20261023-A (never lane: spoofing browser fingerprints) | Pretending to be a person's browser | No | **Keep.** Housekeeping: the URL names strale.dev and moves to strale.io at the website switch-over (DEC-20261105-A). `url-to-text` also passes its own `Strale/1.0` header; check that `safe-fetch` really overrides it (not verified here). |
| Terms-of-service blocklist (LinkedIn, Trustpilot, Glassdoor, Google, Meta and X platforms, Reddit, allabolag, northdata) | `lib/tos-blocklist.ts` | DEC-20261023-A never lane items 4 and 5; per-site rulings DEC-20260427-H, DEC-20260420-H | Serving, for money, access the site forbids | Matches the decision's lists | **Keep.** Adding or removing a host is a decision. These are `policy_blocked`. |
| Vendor terms list (upstream hosts whose terms forbid resale) | `lib/vendor-terms.ts`, `vendor-terms.data.json` | DEC-20261023-A (allowed lane: vendor data whose terms permit resale) | Reselling data we may not resell | No | **Keep.** Not a fetch rule: it gates which APIs a tool may call, so it is not part of the blocked-call count. |
| Private-address and cloud-metadata guard, re-checked on every redirect hop | `lib/url-validator.ts`, `lib/safe-fetch.ts` | Security (F-0-006, SSRF); not a data-access rule | A customer using Strale to reach our own network | No, and it is a security control | **Keep.** Its refusal is the caller's input. |
| Redirect cap: 3 hops by default (5 for robots.txt) | `lib/safe-fetch.ts` (`DEFAULT_MAX_REDIRECTS`) | Not required by any decision | Loops; slow calls | Probably, for pages that go http to https to www to a language path | **Wait for data.** Raise to 5 if the digest shows "Too many redirects" among the top signatures; it is a technical change inside the decision. |
| Size caps (page 16 MB, images 4 MB, robots.txt 500 KB, API responses 4 MB and so on), streamed not buffered | `lib/resource-limits.ts` | Platform hardening (#412, #434) | Memory exhaustion; unbounded cost | Not for the decision; the numbers are ours to tune | **Keep.** A cap crossing is the caller's input. (PageSpeed's own cap went away on 2026-12-23, when `page-speed-test` stopped reading Google's report.) |
| Content-type checks (no PDFs or binary through `url-to-text`; images only for `image-to-text`) | the capability files | Money integrity (binary bodies cannot be stored) | Paid calls failing on the database write | No | Keep. `image-to-text` now reports a wrong type as the caller's input. |
| One Nominatim request per second, 15-minute cache | `capabilities/address-validate.ts`, `address-geocode.ts` | OpenStreetMap usage policy | Being banned by a free provider | No | Keep |

## Findings that were ours (fixed in this PR)

- **Bare domains.** Four tools treated `httpbin.org` as a URL because it starts
  with "http", and left `HTTPS://` in capitals as written
  (`tech-stack-detect`, `meta-extract`, `url-to-text`, `page-speed-test`).
  Fixed with one shared helper (`lib/target-input.ts`). The same one-line check
  exists in other tools, listed in the handoff for a follow-up.
- **dns-lookup and domain-age-check** refused or mangled `https://x.com/path`,
  `www.X.COM.` and `host:443`. Both now read the host out of whatever is sent.
- **address-geocode** failed on `query`, `location` and street/city fields, on a
  non-text address, and gave up when one unknown detail (a flat number) hid the
  street. It now accepts those shapes and tries the address without its leading
  detail, saying so (`match_relaxed`) when it had to.
- **image-to-text** put a model answer that was not JSON, a web page instead of
  an image, and a corrupt image all in "unrecognised". They now land where they
  belong. A model answer that is not JSON gets one retry first.
  *Side effect to watch:* when the retry also fails, that now counts against the
  tool (as it should, it is ours); `image-to-text` completes about half its
  calls, so it may cross the quality floor. The digest will show whether that is
  real.
- **page-speed-test** read two more Lighthouse "the page did not load" codes as
  our fault. They are the caller's page.
- **Timeouts.** Nothing in the code looks too tight for the tools above (15 s
  page fetches, 50 s for a page speed run). No change without the digest's timeout
  signatures.

What this PR cannot tell you: how many of the 376 blocked calls are robots.txt,
how many a site's 403, and how many our terms list. The digest splits blocked
calls into `target_blocked` and `policy_blocked` and shows the top
signatures; read it before touching any rule.

## Weekly: failed calls

Runs from `docs/company/RECURRING.yaml` (`weekly-failed-calls`, every 7 days).

1. Read the latest "Failed calls" comment on the agent bus (posted daily by the
   API once the bus is configured). It lists the 15 tools with the most failed
   paid attempts over the last 7 days, the split by cause, and the top five
   error patterns in each cause. Patterns are scrubbed of hostnames, URLs and
   inputs.
2. For each tool, decide who owns the failure. Ours: fix it from the code with a
   regression test that fails first. The caller's: improve the message so the
   caller can fix it. The target's: leave it.
3. Look at `target_blocked` and `policy_blocked` together with this page's rule
   table. Rule changes inside the decision (retries, redirect caps, input
   handling) are ours to make. Anything that changes DEC-20261023-A goes to
   Petter with the trade-off and a recommendation.
4. Record the run: set `last_run` and `evidence` on the row.

If the bus is not configured, the digest is not delivered; check that first
(the daily job still records its run in `job_schedule`).
