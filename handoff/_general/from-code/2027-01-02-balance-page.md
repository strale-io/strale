Intent: make /topup the page a returning customer recognises as their account.

- The page and footer link are called "Balance and top-up"; /account, /signin and /balance lead there.
- GET /v1/wallet/transactions names the tool or bundle each entry paid for, read through the entry's
  reference to the call. Nothing in the ledger is rewritten: `ops-read.ts` classifies debits by their text.
- Each paid row opens the call's record. The signed link is asked for on the press, not on load: it lets
  anyone read the record, and all calls of one key share a limit of five a second.
- No "Recent calls" list of free and failed calls: it would be a fifth request on load, at that limit.
  The page points to GET /v1/transactions instead.
- The custom amount accepts a comma, and the button states the sum. What is charged is unchanged.

Next: independent review (touches the payment page), then merge and check /topup in production with a key.
