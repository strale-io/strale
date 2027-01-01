Intent: build a paid tool (€0.02) that finds reusable pictures on Wikimedia Commons, `free-image-search`. Hidden, and not to be merged or onboarded before the founder answers the two questions below.

# Free image search on Wikimedia Commons (1 January 2027)

- **Waits for the founder on two points (DQ-59).** First, whether links with licence facts fall under "media as content" in DEC-20261023-A. Second, the personal-data classification: author names, but also titles that name the people shown and links to photos of them. Our list of categories has no value for pictures.
- **Its terms record says `unverified` until he answers**, so `npm run new-tools:check` fails on this branch. That is meant to happen. After a yes, change `resale` to `permitted` with his decision in `decision_ref`.
- The branch stands on `claude/topic-interest`, because both tools use `capabilities/lib/wikimedia.ts`.
- Only CC0, public domain, CC BY and CC BY-SA, and only when Commons' licence code, name and address agree. A picture that needs a credit and has no usable one is left out. Both are counted in the answer.
- **Commons writes names twice:** `Unknown author<span style="display: none;">Unknown author</span>`. Hidden elements are dropped before a credit is read, and names on lines of their own are kept apart by a comma. "Photographer unknown", "Own work", "See description" and the like are no name.
- Commons often answers a search with status 200 and "search is too busy" inside. That is a failed, uncharged call, never "no pictures", and it stops our requests for at least five seconds.
- **The search was busy in several of our live tries on 1 January**, and answered in the others. Watch its first week before it goes on sale.
