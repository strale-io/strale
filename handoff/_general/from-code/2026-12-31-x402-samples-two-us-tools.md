Intent: let a buyer see the reviewed samples of `us-drug-label-lookup` and `fda-safety-search` in the x402 quote, before both go on sale.

- **Cause:** the quote must fit an 8,192-byte header. Too large, it dropped the input sample before the descriptions of the
  answer; on a POST tool that removed the whole discovery block. Both tools were affected, on the old and the v2 route.
- **Fix** (`encodeBudgetedPaymentRequiredHeader`): the notes on the answer's fields go first, then the repeated field lists,
  then the answer's fields. The sample goes last. No manifest loses its published sample now; a test holds that.
- **Other tools:** 24 more, 16 of them on sale, had lost something the same way and now show more. `eurostat-data` and `secure-random` no
  longer repeat their field list in `outputSchema`; it is in the discovery block. Price and payment fields are the same for all.
- `fda-safety-search`: a `limit` above 50 is still lowered to 50, as in our other searches. The schema has the bounds, and the
  description and the summary say it.
- `us-drug-label-lookup`: an empty `..._table` list counts as no table.
- Known answers and health-check inputs are unchanged, and the text sync at boot leaves test suites and results alone.

Left: nothing. openFDA was not called; its allowance was used up that day.
