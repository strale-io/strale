# Changelog

## 0.1.7 (unreleased)

- Fixed: a paid call that timed out after 30 seconds and was sent again could be charged twice. `STRALE_EXECUTE` now waits 65 seconds, longer than the server may run, and sends an `Idempotency-Key`. After a timeout, a lost connection or an unreadable answer it returns that key; calling again with it collects the first result without a second charge.
- Fixed: the tools did not register or run on a real Composio client. They now work, as `STRALE_SEARCH`, `STRALE_EXECUTE` and `STRALE_BALANCE`, with `composio` 0.11 to 0.13, and the requirement says so. Composio 0.14 removed the registration call this package uses.
- Sending the key of a call that already failed now says it was not charged and to leave the key out.

## 0.1.6

- `STRALE_SEARCH` returns its matches; earlier versions answered every search with an empty list.
