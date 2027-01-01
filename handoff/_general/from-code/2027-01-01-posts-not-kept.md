Intent: make "no storage" true for posts that people write on open networks (DEC-20270101-D), starting with `hacker-news-search`, which is already on sale.

- `apps/api/src/lib/not-kept-outputs.ts` lists the tools whose answer is never written down. The caller gets the answer; every record, test copy, hash and receipt gets a short record (fields we name, number of items, a hash).
- A repeated Idempotency-Key or x402 payment is not charged again and returns that record with a note. It does not read live again.
- Block 0225 (M164) clears the answers of this tool that our own tests stored. Customers' past transactions are not touched: they age out after 90 days as before.
- Open for Petter: DQ-60. Y Combinator's terms forbid commercial use of Hacker News unless expressly authorized.
- Open: `hacker-news-search` does not refuse a private person's name as the search.
- After deploy, check with `SELECT count(*) FROM test_results WHERE capability_slug = 'hacker-news-search' AND actual_output IS NOT NULL AND NOT (actual_output ? 'answer_not_kept')` (expect 0), the same for `test_suites.baseline_output`, and one row in `startup_migration_applied` for the block.
