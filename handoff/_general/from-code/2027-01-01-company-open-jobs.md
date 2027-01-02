Intent: record what `company-open-jobs` reads, what the job-board systems' terms say, and what must happen before it can be sold.

# company-open-jobs (1 January 2027)

- New paid tool, €0.05, not onboarded and not on sale. It lists a company's open jobs from its public board on Greenhouse, Ashby or Recruitee, with totals by team and place.
- Petter said yes on 2 January 2027 (DEC-20270102-E, DQ-57): the terms of all three are silent for outside readers, the tool may open the company's own website, and the label is name. The records stay `unverified`, because that is what the terms say. Each record names the decision in `accepted_in`, which the launch check has read since the same day, so `npm run new-tools:check -- --slug company-open-jobs` passes. Do not write `permitted` in its place.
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

Those seven are websites that name the board, read again with today's code. N26 sends some visitors from its front page to a test page (`/en-eu/var054`) and is then refused by the address rule; on other reads it landed on `/en-eu` and its board was found. The board must also carry the domain's name. That holds for Figma by the name in its saved answer, and for Linear, Notion, OpenAI and Ramp by their Ashby address. For Cloudflare and N26 the address fits, but the name their board gives has not been checked.

Three rules decide what a website can give (`isMainAddress` in `lib/careers-page.ts`, `byWebsite` and `bearsName` in `apps/api/src/capabilities/company-open-jobs.ts`):

- Only a site's main address or plain careers page is taken, after at most one language part. Any other path, a query, "#", user name or port is refused before a request, and so is a page that redirects to such an address (a change of only http, "www." or the last slash does not count). On a shared platform those choose one company, and the platform's own board would match the domain. Do not add exceptions for single sites; add a careers path to the list if it is a plain one.
- A board is answered only when it says itself that it is this company's: its company name, or on Ashby its address, is the domain's name, apart from case, spaces, accents, punctuation and legal form. Where and how the website names it counts for nothing. Two earlier versions judged the link's place and wording, and each review found new ways to get another company's jobs. Do not bring that back.
- Zero open jobs is never answered from a website, only for a board whose address was sent.

Anything else is a free refusal that names the board found and asks for its address. `lib/careers-page.ts` only collects the boards named on at most four pages.

On Ashby a name that is a common word, a place or a well-known tool is refused, because its adverts are the only evidence there (`lib/ordinary-words.ts`). "City, CO" and other codes that are both a US state and a country give a country only when the city is in `lib/state-codes.ts` or the city table.

## Requests per call

One to a job-board system for a board address or a domain, at most six for a name (two spellings on three systems). For a domain also at most four pages of the company's site, each with up to three redirects, and the robots.txt of each host. The shared retry can run the call once more after a timeout or server error. It does not after a 429 from a job board, which also stops the other systems.

Greenhouse also has job pages on `job-boards.eu.greenhouse.io`. The one tried there (2027-01-01) is not in the public service the tool reads. The same token on the service that is read can be another company's board, or an empty one, so every regional Greenhouse address is refused by name (`OTHER_SYSTEMS`), sent or linked. `parseBoardAddress` takes only the exact hosts that are read.

A page over 8 MB is refused (`MAX_CAREERS_PAGE_BYTES`); the largest real careers page seen was 4.5 MB.

## After the yes

1. Done on 2 January 2027: the label is confirmed, and the three terms records name the decision. `data_access.checks` stays `pending`, as for `charity-lookup-uk`: a test allows `recorded` only where the terms permit resale.
2. Done on 2 January 2027: the launch check accepts a source the founder accepted by name (see above). A fourth system needs its host in `config/accepted-sources.json`, and so a decision that covers it.
3. Onboard it hidden through the normal pipeline, run the known answer in production, and call it once by name, by domain and by board address.
4. Add the three systems to the weekly source checks if it starts to sell.
