Intent: build three paid tools (€0.02 each) on openly licensed data: `website-popularity`, `topic-interest` and `free-image-search`. One commit each, so that one can be dropped. Hidden: each needs review, a merge, an onboarding run and its first green week.

# Three tools on open data (1 January 2027)

## website-popularity

- Two lists of about a million names, read as files and held in memory (about 44 MB in each running API process). A call sends nothing to the sources, so 50 names cost the same as one.
- **Chrome UX Report** (Google, CC BY 4.0), monthly. Google gives the ranking out only through BigQuery, which wants a billing account. The file read is the public monthly copy at github.com/zakird/crux-top-lists. If the copy stops, the tool refuses, uncharged, once its newest month is more than four months old.
- **Majestic Million** (CC BY 3.0), renewed daily, read about once a week. It measures links, not visits, and the answer says so.
- One list without the other is a failed, uncharged call. A read that takes longer than 11 seconds goes on in the background and the caller is told to come back in 30 seconds. Seen from a cold start: under 3 seconds.
- A site's Chrome band is the best of its own address and every address below it. `own_address_band` is the exact address. Seen: www.wikipedia.org is in "10,001 to 50,000" and en.wikipedia.org in the top 1,000.

## topic-interest

- Wikimedia's page view API (CC0) and the Wikipedia API, which finds the article. A topic is matched by title and Wikipedia's own redirects, never by a near match.
- **Wikimedia's monthly figure is the sum of the days asked for.** A request ending on the 1st gives one day's views for that month. The tool asks to the month's last day, and a month counts from three days after it ended. Checked against the daily figures of two articles over 36 months: all equal.
- Every request to Wikimedia goes through `capabilities/lib/wikimedia.ts`: one at a time for the whole process, at most 170 a minute, and a stop for as long as a 429 says.
- A topic can be a person, so it is marked as processing personal data (`name`). That classification waits for the founder.
