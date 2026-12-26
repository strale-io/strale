Intent: a bad or partial download must never remove the stored Cypriot directors.

**Finding.** `ingest-cy-directors` removed every stored row the run had not seen, with no minimum. An error page answered as success gave no usable rows, so the whole table was removed and the run was recorded as a success.

**Now:** nothing is removed when the file has no usable rows, or when more than a tenth of the stored rows are not in it. The tenth is of the rows stored before the run, or of the last successful run's row count if that is smaller, so the rows a refused run adds do not raise it. The run is reported as failed, the sync marker is left as it was, and the next run downloads the file again.

A file whose header line does not name the six expected columns in order writes nothing at all.

**One way it stays stuck.** A file with the right header and wrong values is still written before the run is refused. If it adds more than about a tenth as many rows as the table held, every later good file is refused too, until the wrong rows are removed by hand. The message then reads as if the good file were at fault: look for rows whose `last_synced_at` is from the earlier failed run.

**After merge:** check the next `ingest-cy-directors` run. A message "N of M stored rows are not in this file and at most L may be removed; none removed" from a complete file means the register changed by more than a tenth and someone has to look.
