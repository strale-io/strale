Intent: let `us-product-recall-search` answer right after a deploy and when the CPSC has a bad moment, never from an incomplete copy.

# US product recall search: keep the last good copy

**The cause.** The CPSC reports its own database errors as HTTP 200 with one record: `RecallID` 0 and the error text as the
title (recorded 2026-12-23, in the tool's tests). The code refuses it, rightly, but logs "a record came without its number or
title", which reads like a broken recall. A live read on 1 January 2027 at 23:06 UTC gave 10,152 recalls and no unreadable
record, so no entry in the register is broken. The log does not keep what was sent, so for the two failures of that day this
is the likely cause, not a proven one. It hurts because every deploy empties the only copy.

**The design.**
1. Each reading that passes every check is saved in our database (new table `source_copies`, startup block 0227 / M166, one
   row per source, replaced in place; of two saves the newer reading stays). Saving never delays or fails a call.
2. A process without a copy, or with one over 48 hours old, takes up the saved one first (at most 3 seconds), under the same
   checks, with its real reading date and within the same 48 hours. Nothing is read at boot.
3. The CPSC's error record is recognised as such and the log keeps its text. It is not asked again on the spot: the platform
   already tries a failed call once more a second later, and more requests would only load a source in trouble. A register with an unreadable record is still refused whole. A register more than 50 recalls shorter than the saved copy is
   refused too, also after a deploy; since when it has been shorter is saved with the copy, so deploys do not restart that day.

## Resume

- Done: code, block 0227 / M166, unit and integration tests, manifest freshness text, one of the two allowed live reads.
- Left: customer run with a stand-in source, red-without-the-fix checks, preflight, draft PR, CI. Delete `node_modules` and
  `/tmp/strale-verify-recall` at the end.
- Next: `npm run preflight`.
