Intent: build a paid tool (€0.02) on openly licensed data, `website-popularity`. Hidden: it needs review, a merge, an onboarding run and its first green week. Two more from the same work, `topic-interest` and `free-image-search`, each wait for the founder's yes in a pull request of their own.

# Website popularity from open data (1 January 2027)

## website-popularity

- Two lists of about a million names, read as files and held in memory (about 44 MB in each running API process). A call sends nothing to the sources, so 50 names cost the same as one.
- **Chrome UX Report** (Google, CC BY 4.0), monthly. Google gives the ranking out only through BigQuery, which wants a billing account. The file read is the public monthly copy at github.com/zakird/crux-top-lists. If the copy stops, the tool refuses, uncharged, once its newest month is more than four months old.
- **Majestic Million** (CC BY 3.0), renewed daily, read about once a week. It measures links, not visits, and the answer says so.
- One list without the other is a failed, uncharged call. A read that takes longer than 11 seconds goes on in the background and the caller is told to come back in 30 seconds. Seen from a cold start: under 3 seconds.
- A site's Chrome band is the best of its own address and every address below it. `own_address_band` is the exact address. Seen: www.wikipedia.org is in "10,001 to 50,000" and en.wikipedia.org in the top 1,000.
