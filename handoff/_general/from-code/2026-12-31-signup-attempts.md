Intent: a mistake by an agent that signs up with POST /v1/signup must not use up the one account its address may create that day.

# Sign-up attempts and the daily account (31 December 2026)

- Before: the daily limit counted requests, before the handler looked at them. A bad email, a missing free call or a taken address locked the address out until midnight UTC.
- Now `apps/api/src/lib/signup-limit.ts` holds two limits. One new account per address and UTC day is counted inside the transaction that creates the account, so nothing has to be given back. Ten attempts per address and day (IPv6: per /64) are counted before the handler.
- The daily count has a new key (`signup-account:`), because the old one counted refused requests too. An address that signed up under the old version on the day of the deploy can create one more account that day.
- Tests against real PostgreSQL: `apps/api/src/routes/signup-limit.integration.test.ts`.
- The registration answer and the welcome email showed old prices for paid examples. Both now read them from the live catalogue and leave out a tool that is not listed.
