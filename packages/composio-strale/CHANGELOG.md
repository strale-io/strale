# Changelog

## 0.2.0

- **Breaking:** the tools now attach to a Composio session. `register_strale_tools(composio)` and `StraleToolkit.register(composio)` are gone; pass `strale_tools(composio)` to `composio.create(..., experimental={"local_tools": ...})`. Composio 0.14 removed the registration the old functions used.
- **Breaking:** a paid tool no longer runs under a silent limit of €2.00. Its price has to be approved first: the agent sends `max_price_cents`, or you set `strale_tools(composio, max_price_cents=50)`, which no call can go above. Without either, `STRALE_EXECUTE` runs free tools only and answers a paid one with its price, uncharged.
- `STRALE_SEARCH` now returns each tool's `price_cents`, `is_free_tier` and `input_fields`, and its full description. The three tools' descriptions say what each one does, that `STRALE_EXECUTE` spends money, and in which order to use them.
- Tested with `composio` 0.20 to 0.37. Earlier versions of this package could not run their tools on any Composio release tried.
- Tool names start with `LOCAL_` when an agent sees them, for example `LOCAL_STRALE_EXECUTE`. `session.execute()` also takes the name without it.
- Fixed: a paid call that timed out after 30 seconds and was sent again could be charged twice. `STRALE_EXECUTE` now waits 65 seconds, longer than the server may run, and sends an `Idempotency-Key`. After a timeout, a lost connection, a gateway error or any other answer that is not Strale's own it returns that key; calling again with it collects the first result without a second charge.
- Fixed: a slow tool, which answers while it is still running, now returns the `idempotency_key` that collects its result. Before, asking again was a new paid call.
- A retry that meets another error, such as a rate limit, keeps its `idempotency_key`. Inputs that cannot be sent as JSON are refused with a plain message.
- A call that never left your machine now says that nothing was charged.
- An API key with a trailing line break is now handled; one with other characters that cannot be sent is refused when the toolkit is created. Search and balance report a failed connection as an `error` in the result.
- `strale_tools` warns on `composio` 0.20 to 0.31, where the session option is called `custom_tools`.
- The package includes its licence file.
- Sending the key of a call that already failed now says it was not charged and to leave the key out.

## 0.1.6

- `STRALE_SEARCH` returns its matches; earlier versions answered every search with an empty list.
