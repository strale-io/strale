# The record that a tool was taken off sale is no longer deleted after 30 days

The daily retention job now leaves the listing changes the relisting job reads
in `health_monitor_events`. `lib/data-retention.ts` still deletes them after
180 days. Records already deleted cannot be restored.

Still open: after 180 days such a tool reads as never listed again. A takedown
that must last longer needs `deactivation_reason` set on the tool, or a
separate decision on how long to keep the record.
