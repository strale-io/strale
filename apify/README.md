# Website tools for Apify

Tools that run as Actors in [Apify's store](https://apify.com/store). Each takes a list of addresses and gives one row for each.

| Folder in `tools/` | What it does | Shared code it uses |
|---|---|---|
| `tech-stack-detector` | What a website is built with | `tech-stack-detect` |
| `link-status-checker` | Status, redirects and broken links | `redirect-trace`, `broken-link-check` |
| `page-speed-audit` | Loading times, score and fixes, in Chrome | `page-speed-test` |
| `website-health-audit` | Search, accessibility, security headers, certificate, robots.txt | `seo-audit`, `accessibility-audit`, `header-security-check`, `robots-txt-parse` |
| `web-page-to-markdown` | The main text of a page | `url-to-markdown`'s converter |

They run on Apify's machines on their own. They do not call our API, need no key and use no proxy. Nothing here is published yet: [PUBLISHING.md](PUBLISHING.md) has the steps.

## How it fits together

- **The checks** are the files in `apps/api/src/capabilities/`, unchanged, so a fix there reaches both products.
- **`scripts/build.mjs`** packs a tool and the files it needs into `dist/<tool>/`. `scripts/swaps.mjs` replaces the few files that reach the database, the log sink or the rendering service by small stand-ins from `core/swaps/`. The build stops if a part of the API that may not be in a tool gets in.
- **`core/run.ts`** takes the list, checks a few addresses at a time, writes the rows and decides what is paid for. **`core/platform.ts`** is the only file that knows Apify. **`core/failures.ts`** has the text for every reason an address can fail.
- **`tools/<tool>/`** has one file of code, the store's forms and tables (`.actor/`), the store page (`README.md`) and its search texts (`listing.json`).

## Rules every tool keeps

These come with the shared code and `core/`. `npm test` checks them for every tool.

- It opens public addresses only: no private or internal network, and no site in `apps/api/src/lib/tos-blocklist.ts`. Every redirect is judged again.
- It says who it is, reads robots.txt before it reads a page, and stops at a login, a block or a bot check.
- At most two addresses of one site are visited at the same time. Each page has a limit on time and size.
- Only an address with a result is paid for. Every other one gets a row that says why.
- A store text never mentions or links to our own site or products (Apify's rule). The one exception is the name `StraleBot`, without a link: site owners need it for their robots.txt. A store text never names a price either; prices are set in Apify.
- Every package and every list of data allows commercial use: [LICENCES.md](LICENCES.md).

## Work on a tool

From the repository's root, once: `npm ci`, then `cd apify && npm ci`. Then, in `apify/`:

```bash
npm run local -- link-status-checker https://example.com   # builds it, runs it here and prints the rows
npm run typecheck
npm test
npm run licences
```

`page-speed-audit` needs Chrome. Set `CHROME_PATH` if it is not in its usual place.

## Add a tool

1. **Choose the check.** Take a file from `apps/api/src/capabilities/` that reads public pages and calls no paid service. Look up its source in `AGENTS.md`, rule 6.
2. **Copy the folder** of the tool most like it, for example `tools/tech-stack-detector`, and rename it. The folder's name is also the name to give the Actor in Apify's console; Apify does not take it from `actor.json` when it builds from Git.
3. **Write `tool.ts`.** Import the check, call `runCapability("<its name>", { … })` and return the row. Return only what a reader of the table needs, and no text that speaks of our API. For a page that cannot be checked, throw a `Failure`.
4. **Build it:** `npm run build -- <tool>`. If it stops on a part of the API, add a small stand-in to `core/swaps/` and name it in `scripts/swaps.mjs`. If it asks for an npm package, add that to `package.json` at the version the API uses, and check its licence.
5. **Describe it** in `.actor/`: `input_schema.json` (every required field with a working `prefill`), `dataset_schema.json` (every column, with `null` where a value can be missing; Apify refuses a row that does not fit) and `actor.json` (title, description, memory). A tool that needs Chrome uses `Dockerfile.chrome`.
6. **Run it** with `npm run local`: a page that works, one that does not exist and one with odd content. Note its memory and time.
7. **Write `README.md` and `listing.json`.** Use a real row from your own run as the example. Say what the tool cannot do. Use your own words, and no other company's name as if it were involved. Add the tool to the list at the end of `PUBLISHING.md`.
8. **Add it to the tests** in `test/tools.test.ts`; the store texts and forms are tested without that.
9. **Publish it** by [PUBLISHING.md](PUBLISHING.md).
