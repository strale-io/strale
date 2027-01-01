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

## free-image-search

- **Waits for the founder on two points:** whether links with licence facts fall under "media as content" in DEC-20261023-A, and the personal-data classification (author names). Its commit is the last one and can be dropped alone.
- Only CC0, public domain, CC BY and CC BY-SA, and only when Commons' licence code, name and address agree. A picture that needs a credit and has no usable one is left out. Both are counted in the answer.
- Commons often answers a search with status 200 and "search is too busy" inside. That is a failed, uncharged call and never "no pictures".
- **The search was busy in several of our live tries within one hour**, and answered in the others. Watch its first week before it goes on sale.

## Checked

- Each tool's known answer and health check, run against the real sources on 1 January 2027: all expected fields match.
- On a local copy of Strale with recorded replies: €0.02 is taken for an answer, nothing for a refusal or a failed source, and the x402 quote is $0.0216.
- Not run: `onboard.ts --dry-run`, which wants a production write credential. The manifest and structure gates were run on their own and pass.
