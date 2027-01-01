Intent: build a paid tool (€0.02) on Wikipedia readership, `topic-interest`. Hidden: its personal-data classification waits for the founder, and nothing is merged or onboarded before he answers.

# Topic interest from Wikipedia page views (1 January 2027)

- Wikimedia's page view API (CC0) and the Wikipedia API, which finds the article. A topic is matched by title and Wikipedia's own redirects, never by a near match.
- **Wikimedia's monthly figure is the sum of the days asked for.** A request ending on the 1st gives one day's views for that month. The tool asks to the month's last day, and a month counts from three days after it ended. Checked against the daily figures of two articles over 36 months: all equal.
- Every request to Wikimedia goes through `capabilities/lib/wikimedia.ts`: one at a time for the whole process, at most 170 a minute, and a stop for as long as a 429 says.
- A topic can be a person, so it is marked as processing personal data (`name`). That classification waits for the founder.
