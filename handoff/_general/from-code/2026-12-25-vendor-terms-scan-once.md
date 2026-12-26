Intent: make the vendor-terms guard finish in seconds without checking less.

`exactCallers` in `apps/api/src/lib/vendor-terms.test.ts` now finds the files that call a vendor once per lookup, then tests reachability per executor. Before, it scanned the source files again for every executor.

**Keep it per lookup.** The list is never kept from one lookup to the next, because the fixture tests add files between lookups. A kept list fails four of those tests.

**Checked:** same 187 tests before and after. Old and new expressions agreed for every vendor record against every source file. A planted unrecorded executor fails the guard both ways.
