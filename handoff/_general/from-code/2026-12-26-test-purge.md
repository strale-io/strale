# Tests that could not catch anything are gone

About 5,300 lines of tests were removed across some 200 files: tests that could
not fail, tested a local copy or a library instead of our code, checked that a
removed thing is still gone, repeated what the types prove, or repeated a test
that stays. Every removal was named by the slop audit, confirmed by a second
agent, and checked again against the code before it went. Tests of startup
migrations were left alone. No product code changed.

Left on purpose: `solution-execute.test.ts` tests only local copies, but the
customer promise inventory (P-043) cites it as proof. That promise needs a real
test first.
