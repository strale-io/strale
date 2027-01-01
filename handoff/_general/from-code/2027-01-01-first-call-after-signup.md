Intent: someone who has just signed up gets a working answer with one click, and an agent gets a call it can send as it is.

## What changed

- `/signup`, after the account is made: a "Run it" button calls the free example tool (`firstCallTool` in `content/docs-facts.ts`, the same one the docs use) with the new key and shows the answer. Under it: the same call for curl, Python, JavaScript, Claude Code and other MCP clients with the key filled in, then four tools to try next (`content/next-tools.ts`, first one on sale in each line).
- The call sends `max_price_cents: 1`. That is below every free tool's list price, so it is free or refused, never charged.
- Links in that view open in a new tab. The key is shown once, and before this the first link took the person away from it. The site's menu and footer still do.
- The sign-up form says why an address was refused, and tells a returning customer where to look for their key.
- `POST /v1/signup` returns `first_call`, and so does its "make a free call first" refusal. `POST /v1/auth/register` builds `try_free` from the same place (`apps/api/src/lib/first-call.ts`), so it no longer names a free tool that is paused.

## Rules to keep

- The key goes into the page's text and the `Authorization` header, nowhere else. `test-browser/first-call.browser.test.mjs` checks addresses, request bodies, storage and analytics.
- `getFirstCall` must never throw: the account already exists, and that answer is the only place the key is shown.

## Left alone

The welcome and activation emails. Suggestions are in the pull request.
