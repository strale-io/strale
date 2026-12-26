Intent: a bad or partial download must never remove the stored Cypriot directors.

**Finding.** `ingest-cy-directors` removed every stored row the run had not seen, with no minimum. An error page answered as success gave no usable rows, so the whole table was removed and the run was recorded as a success.

**Now:** nothing is removed when the file has no usable rows, or when more than a tenth of the stored rows are not in it. The run is reported as failed, the sync marker is left as it was, and the next run downloads the file again.

**After merge:** check the next `ingest-cy-directors` run. A message "N of M stored rows are not in this file; none removed" from a complete file means the register changed by more than a tenth and someone has to look.
