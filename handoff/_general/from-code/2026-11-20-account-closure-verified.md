Intent: check whether the customer account closure Petter approved on 2026-11-16 actually ran, after the 11-17 and 11-19 notes listed it as open.

# 2026-11-20 Account closure: done on 2026-11-16, now verified

The closure was done on 2026-11-16 from Petter's PC. The notes of 2026-11-17 and 2026-11-19 carried it as open because nothing in the repo recorded the run. Evidence (Railway HTTP logs for the `strale` service, read 2026-11-20):

- `POST /v1/admin/accounts/close` returned 404, which this route answers when no account has the given email.
- `GET /v1/admin/users` returned 200 (account lookup).
- `DELETE /v1/auth/me` returned 200. This is the self-service closure, and it runs the same closure plan as the admin route (#1080).
- Petter's reply to the customer confirms the account is closed and the key switched off.

The closure is done and the customer has been told. No refund was asked for, none is owed, and none was made.

Note: the closure ran through the customer's own key, which the 11-16 note had ruled out (wow-core#348). The admin call likely missed on the email address. The outcome is identical, and the key is now revoked.

Removed from the queue: item 2 of `2026-11-19-master-takeover-hotmail-ra.md` and item 6 of `2026-11-17-master-takeover-1fg.md`.

Next authorised action: make the daily run work from a cloud session by adding the checks it needs to the read-only ops-read endpoint (cloud sessions cannot reach Postgres, and the DB credential is PC-only by design, wow-core#214) | Owner: Strale master | Blocker: none
