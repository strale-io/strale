Intent: let `timezone-lookup` answer "UTC", "GMT", "GMT+1" and abbreviations with one meaning, say how each was read, and refuse, unbilled, the ones with several meanings by naming them.

Stacked on `claude/wrong-facts-1` (PR 1349).

- An offset or abbreviation is a fixed offset on every date. "CET" is UTC+1 also in July; the note says that the IANA zone CET, which has summer time, was not used.
- "GMT+1" is one hour ahead of UTC, as people write it. The IANA name `Etc/GMT+1` is one hour behind. The answers to both say so, and `timezone` holds the IANA name with the reversed sign (`Etc/GMT-1` for UTC+1).
- The IANA database has fixed zones for whole hours only. For UTC+5:45 `timezone` is null, and the offset and local time are given.
- Refused with their meanings: AMT, AST, BST, CDT, CST, ECT, EST, GST, IST, MST, PST.
- The notes for abbreviations with summer time ask for a city or coordinates, because no listed city uses ACST, NST, ADT, AKST or HST.
- A query of more than 1,000 characters is refused, unbilled.
- Sources for the abbreviations, read on 2026-12-24: the IANA tz database's `theory.html` and Wikipedia's "List of time zone abbreviations". The tests check every accepted offset against a zone in the tz database that uses it.
- Sources for the reversed sign: the tz database file `etcetera`, release 2026e.

Not covered: names in words ("Central European Time", "Eastern Time"), "MET", "SST", "WST", "EST5EDT" and a bare "+2" are refused, unbilled.
