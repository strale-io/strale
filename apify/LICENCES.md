# Licences

What the tools are made of, and why each part may be used in a paid tool whose source is not shown.

`npm run licences` lists every npm package with its licence and fails on one that is not on its list. A test runs the same check.

## npm packages

| Licence | Why it is fine |
|---|---|
| MIT, MIT-0, ISC, 0BSD, BSD-2-Clause, BSD-3-Clause, BlueOak-1.0.0 | Commercial use is allowed. Their notices travel along in `node_modules`. |
| Apache-2.0 | The same, with a patent licence. Covers the Apify SDK, Lighthouse, Readability and Puppeteer. |
| CC0-1.0 | Public domain. |
| MPL-2.0 | One package, `axe-core`, which Lighthouse brings along. Only changes to its own files would have to be shared, and none are made. The page speed audit does not run it. |

There is no GPL, AGPL or LGPL package, and none without a licence.

## Data

| Data | Where it comes from | Terms |
|---|---|---|
| Technology signatures | `apps/api/src/capabilities/lib/tech-signatures.ts`, written by hand for this repository from each vendor's own installation instructions | Ours |
| Public Suffix List | Inside `tldts` | MPL-2.0, used unchanged |
| Names of third-party services | `third-party-web`, which Lighthouse brings along | MIT |

Fingerprint lists of other detectors are often GPL or closed. Never copy from one. The top of `tech-signatures.ts` says how to add a technology.

## The browser

Google Chrome is not in this repository. It is part of Apify's own image `apify/actor-node-puppeteer-chrome`, which Apify offers for Actors.

## Names

Lighthouse, Chrome and Google are names of Google. A listing may say what a tool measures with, but may not use them in a title or logo, or suggest that Google is involved. The same goes for every other product a tool names.
