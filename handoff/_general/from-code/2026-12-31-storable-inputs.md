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

## How deep things may nest

- Input: at most 100 levels (`MAX_INPUT_DEPTH`), refused with a 400 on every route, the free x402 tools included. The deepest input measured earlier had 42 (`canonical/jcs.ts`). Where a call can be paid over x402 the payment is checked first, then the input, then the payment is claimed. The gateway reads the body only after the payment check, as it did before.
- Answer: at most 200 levels, which is as deep as `toStorableJson` cleans. The gap is there because a tool can hand its input back inside its answer (`diff-json` does). A deeper answer becomes `AnswerTooDeepError` in `getExecutor`, the one place every tool's answer passes: the call fails, is recorded as failed and is not charged or settled. It counts as Strale's fault and never against the tool. In a bundle that step is withheld, so the bundle is not charged either.
- `x402_orphan_settlements` takes everything: characters are removed, and what nests deeper than 200 levels is replaced by "[nested too deep to be recorded]".
- A monitor whose inputs nest more than 100 levels deep is refused with the same sentences. Inputs and names with characters that cannot be stored were already refused there. A null character in `callback_url` is a 400.

## Left as it is

- `name-parse` and tools like it judge the input as sent: a name that is only a null character is not blank to them, so the call runs and is charged, and the record shows an empty name.
- A null character in a tool's slug still gives a 500, uncharged. `/v1/do`, batches and bundles each look the slug up themselves, so there is no one place to answer 404.
- The record does not say that characters were left out of the input, as `provenance.unstorable_chars_removed` does for an answer. The only field that fits is `audit_trail`, which four builders write and which is shown publicly, and bundles have no input hash there to put it next to.
- `failed_requests.task` loses its log row for a task text with a null character.
