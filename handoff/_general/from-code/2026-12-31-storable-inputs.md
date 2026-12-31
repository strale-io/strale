Intent: every call keeps its record when the input holds a character the database cannot store.

# Inputs with half an emoji or a null character (31 December 2026)

- What was wrong: the input was written to `transactions.input` as sent. PostgreSQL refuses U+0000 and half of a surrogate pair in jsonb. By wallet, in a batch, over A2A and MCP the call answered 500 and nothing was charged. Over x402 the payment settled and the record stayed `executing` at price 0.
- The same happened with such a character in `?src=`, or an emoji cut at 300 characters there (`client_meta`), and over x402 with an input nested some thousand levels deep.

## What each value is computed from

| Value | Computed from |
|---|---|
| What the tool gets | the input as sent |
| `transactions.input` and the orphaned payment's copy | the input without those characters, secrets masked (`inputForPersistence`) |
| `audit_trail.input_hash` | the same stored form, so the hash can be checked against the record |
| Idempotency fingerprint, all wallet routes | the input as sent, secrets masked (`inputForFingerprint`), as before: the input with and without the character are two requests, and the second gets 409 |
| Replay by wallet | `Idempotency-Key` and that fingerprint |
| Replay over x402 | the hash of the payment header, never the input |

An input without such a character is stored and hashed exactly as before.

- An input nested more than 200 levels deep is refused with a 400 on every route, over x402 before the payment is verified. `toStorableJson` cleans to that depth. The deepest input measured earlier had 42 levels (`canonical/jcs.ts`).

## Left as it is

- `POST /v1/monitors` (off unless `STRALE_MONITORS_ENABLED`) stores `inputs` and `name` as sent, so such a character will give a 500 when a monitor is created (read in the code, not run). No money moves. A monitor runs on the stored input, so cleaning there would change what the tool gets; refusing with a plain 400 is probably right.
- `name-parse` and tools like it judge the input as sent: a name that is only a null character is not blank to them, so the call runs and is charged, and the record shows an empty name.
- A null character in `capability_slug` still gives a 500 on `/v1/do`, uncharged.
- `failed_requests.task` loses its log row for a task text with a null character.
