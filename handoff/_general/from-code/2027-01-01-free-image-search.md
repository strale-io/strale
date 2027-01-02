Intent: build a paid tool (€0.02) that finds reusable pictures on Wikimedia Commons, `free-image-search`. Hidden until it is reviewed and onboarded; the founder approved the sale on 2 January 2027 (DEC-20270102-E).

# Free image search on Wikimedia Commons (1 January 2027)

- **Answered by the founder on 2 January 2027 (DQ-59, DEC-20270102-E).** Links, licence and credit line are not "media as content" in DEC-20261023-A; the picture itself would be. The label is name, which also stands for titles that name the people shown and links to photos of them: our list of categories has no value for pictures. The terms record now says `permitted` and names the decision.
- The branch stands on `claude/topic-interest`, because both tools use `capabilities/lib/wikimedia.ts`.
- Only CC0, public domain, CC BY and CC BY-SA, and only when Commons' licence code, name and address agree. A picture that needs a credit and has no usable one is left out. Both are counted in the answer.
- **Commons writes names twice:** `Unknown author<span style="display: none;">Unknown author</span>`. Hidden elements are dropped before a credit is read, and names on lines of their own are kept apart by a comma. "Photographer unknown", "Own work", "See description" and the like are no name.
- Commons often answers a search with status 200 and "search is too busy" inside. That is a failed, uncharged call, never "no pictures", and it stops our requests for at least five seconds.
- **The search was busy in several of our live tries on 1 January**, and answered in the others. Watch its first week before it goes on sale.
