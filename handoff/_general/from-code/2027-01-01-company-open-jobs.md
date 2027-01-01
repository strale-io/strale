Intent: record what `company-open-jobs` reads, what the job-board systems' terms say, and what must happen before it can be sold.

# company-open-jobs (1 January 2027)

- New paid tool, €0.05, not onboarded and not on sale. It lists a company's open jobs from its public board on Greenhouse, Ashby or Recruitee, with totals by team and place.
- It waits for DQ-57: the terms of all three are silent for outside readers, and for a domain the tool opens the company's own website, which needs the founder's yes by name. `npm run new-tools:check -- --slug company-open-jobs` fails on TERMS until then. That is correct; do not change the records to make it pass.
- Recruitee's record does not show up in that check, because its host name is made at run time (`{company}.recruitee.com`). The manifest's `upstream_note` says so.

## Systems left out (terms read 1 January 2027)

| System | Why | Where |
|---|---|---|
| SmartRecruiters | robots.txt of its API: "User-agent: * Disallow: /" | https://api.smartrecruiters.com/robots.txt |
| Teamtailor | users must not "transmit, resell or distribute the Service, any part thereof or any material or information that you receive"; its API needs a key | https://www.teamtailor.com/en/terms-and-conditions/ |
| Personio | the terms page answered 429 and the support page 403, so they are unread | https://www.personio.com/terms-of-use/ |
| Workable | documents a public address, but it answered 429 to both calls | https://help.workable.com/hc/en-us/articles/115012771647 |
| Lever | refused an earlier reading and was not tried again | |

Nothing in the code calls them. An address on one of them gets a free refusal that names the system.

## How well it finds a board

20 well-known companies, by domain: seven found (Figma, Linear, Notion, OpenAI, Cloudflare, Ramp, N26). Six more by name: Stripe, Airbnb, Databricks, Datadog, Discord, Coinbase. GitLab's site leads to a board that holds only a talent pool, which is a free failure. Spotify, Microsoft, IKEA, Netflix, Klarna and Reddit were not found by domain and not tried by name.

The board can be another company's: a site can name one, or a domain can lead to a new owner's site. Rules in `apps/api/src/capabilities/lib/careers-page.ts`:

- The site's own careers link comes first. On a home page only a plain "Careers" link straight to a board counts, or a short link about jobs when the site has no careers page.
- A board in a card, headline or customer story is never the answer. If nothing else is found, the free refusal names it.
- Links that lead both to a board and to a system the tool does not read are a free refusal.
- A board that is only named in the page's source counts when nothing points elsewhere, and never when it is empty.
- Every answer names the page and asks the caller to check.

On Ashby a name that is a common word, a place or a well-known tool is refused, because its adverts are the only evidence there (`lib/ordinary-words.ts`). "City, CO" and other codes that are both a US state and a country give a country only when the city is in `lib/state-codes.ts` or the city table.

## Requests per call

One to a job-board system for a board address or a domain, at most six for a name (two spellings on three systems). For a domain also at most four pages of the company's site, each with up to three redirects, and the robots.txt of each host. The shared retry can run the call once more after a timeout or server error. It does not after a 429 from a job board, which also stops the other systems.

Greenhouse also has job pages on `job-boards.eu.greenhouse.io`. The one tried there (2027-01-01) is not in the public service the tool reads, so it is a free failure.

## After a yes

1. DQ-57 also asks the founder to confirm the personal-data label, which is prepared as yes, for names, because a name typed into a job title stays. Change the manifest if the answer is different. Then set `data_access.checks: recorded`, and record the founder's acceptance in the three terms records the way `vendor-terms.ts` asks.
2. Onboard it hidden through the normal pipeline, run the known answer in production, and call it once by name, by domain and by board address.
3. Add the three systems to the weekly source checks if it starts to sell.
