# Changelog

## 0.2.0 (unreleased)

- **Breaking:** the tools now attach to a Composio session. `register_strale_tools(composio)` and `StraleToolkit.register(composio)` are gone; pass `strale_tools(composio)` to `composio.create(..., experimental={"local_tools": ...})`. Composio 0.14 removed the registration the old functions used.
- Tested with `composio` 0.20 to 0.37. Earlier versions of this package could not run their tools on any Composio release tried.
- Tool names start with `LOCAL_` when an agent sees them, for example `LOCAL_STRALE_EXECUTE`. `session.execute()` also takes the name without it.
- Fixed: a paid call that timed out after 30 seconds and was sent again could be charged twice. `STRALE_EXECUTE` now waits 65 seconds, longer than the server may run, and sends an `Idempotency-Key`. After a timeout, a lost connection or an unreadable answer it returns that key; calling again with it collects the first result without a second charge.
- Sending the key of a call that already failed now says it was not charged and to leave the key out.

## 0.1.6

- `STRALE_SEARCH` returns its matches; earlier versions answered every search with an empty list.
