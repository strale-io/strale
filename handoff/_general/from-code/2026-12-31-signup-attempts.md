Intent: a mistake by an agent that signs up with POST /v1/signup must not use up the one account its address may create that day.

# Sign-up attempts and the daily account (31 December 2026)

- Before: the daily limit counted requests, before the handler looked at them. A bad email, a missing free call or a taken address locked the address out until midnight UTC.
- Now `apps/api/src/lib/signup-limit.ts` holds two limits. One new account per address and UTC day is counted inside the transaction that creates the account, so nothing has to be given back. Ten attempts per address and day (IPv6: per /64) are counted before the handler.
- The daily count keeps its old key. On the day of the deploy, addresses the old version locked out stay locked until midnight UTC, and until then the answer tells them that an account was created. It corrects itself the next day.
- Tests against real PostgreSQL: `apps/api/src/routes/signup-limit.integration.test.ts`.
- The registration answer showed old prices for two paid examples. It now reads them from the live catalogue and leaves out a tool that is not listed. The welcome email (`apps/api/src/lib/welcome-email.ts`) still has the same amounts written by hand, for three tools.
