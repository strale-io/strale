Intent: build a paid tool (€0.02) on Wikipedia readership, `topic-interest`. Hidden until it is reviewed and onboarded; the founder approved the sale and the label on 2 January 2027 (DEC-20270102-E).

# Topic interest from Wikipedia page views (1 January 2027)

- Wikimedia's page view API (CC0) and the Wikipedia API, which finds the article. A topic is matched by title and Wikipedia's own redirects, never by a near match. A redirect to a section ("Twitter Blue" leads to "X (social network)#Premium") is not counted: those are the wider article's readers. It comes back as `no_article` with that article as the suggestion.
- **Wikimedia's monthly figure is the sum of the days asked for.** A request ending on the 1st gives one day's views for that month. The tool asks to the month's last day, and a month counts from three days after it ended. The month is left off while its last day is not in. Checked against the daily figures of two articles over 36 months: all equal.
- Every request to Wikimedia goes through `capabilities/lib/wikimedia.ts`: one at a time for the whole process, at most 170 a minute, and a stop for as long as a 429 or 503 says (a busy search counts as one). Replies are kept for an hour, at most 100 of them.
- **Wikimedia sends nothing both for a day that is late and for a day without readers.** So for a recent period the tool first asks which days are in, with one article that is read thousands of times every day ("Coffee" in English). Later days are left off; an empty day before that is a day without readers. This assumes that Wikimedia loads a day for all articles together.
- **Automated traffic that does not name itself is left out only since about May 2020** (Wikimedia's task T251827). The answer carries a note when its period or the year before reaches back before that.
- A topic can be a person, so it is marked as processing personal data (`name`). The founder confirmed that in DEC-20270102-E.
