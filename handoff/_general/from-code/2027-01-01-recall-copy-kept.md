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
2. A process without a copy, or with one over 48 hours old, takes up the saved one first, under the same checks, with its
   real reading date and within the same 48 hours. If the database sends nothing for 3 seconds the CPSC is asked too, and
   whichever good copy comes first answers. Nothing is read at boot.
3. The CPSC's error record is recognised as such and the log keeps its text. It is not asked again on the spot: the platform
   already tries a failed call once more a second later. A register with an unreadable record is still refused whole. One
   more than 50 recalls shorter than the saved copy is refused too, also after a deploy; since when it has been shorter is
   saved with the copy, so deploys do not restart that day. When the saved copy cannot be read in time, a shorter reading may answer, but it does
   not replace the saved copy: that one is taken up when the database answers within
   20 seconds, and otherwise at the next reading, 12 hours later.

**Why an outage lasted ten minutes.** After three failed calls in a row the platform rests a tool (`source_health`), for 5
minutes at first. So one bad moment right after a deploy cost more than that moment. A saved copy keeps those calls from failing.

**What it does not cover.** The first deploy with this starts with an empty table: it protects from the first good reading
after it. A source that is down for more than 48 hours still ends in an uncharged failure. Up to 50 lost recalls go
unnoticed, as before.

## After the deploy

`select source, records, read_at, octet_length(data) from source_copies` must show one row with about 10,150 records after the
first scheduled test. The read-only check role cannot see this table, so run it in Railway's database view. After the next deploy the log must show `cpsc-register-saved-copy-used`.

## Resume

- Done: code, block 0227 / M166, tests, red-without-the-fix checks, preflight, customer run with a stand-in source, one of the
  two allowed live reads.
- Review: GO at 55653a11, rounds 2. Left open, small: a process that saw only short readings for 24 hours may still replace a
  fuller copy that another process saved during that day; the next full reading repairs it.
- Left: merge, the two checks above.
