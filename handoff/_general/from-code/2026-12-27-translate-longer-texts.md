# translate finishes longer texts (2026-12-27)

- translate accepts 20,000 characters but had an answer budget of 2,000 tokens, which cut off a
  translation at roughly 7,000 characters and returned an error. The budget is now 4,000 tokens, and
  the tool's default time on POST /v1/do is 50 seconds instead of 30, because a full answer takes longer.
- Texts between about 14,000 and 20,000 characters can still be refused, unbilled, with advice to split.
- Next action: none.
