# The record that a tool was taken off sale is no longer deleted after 30 days

The daily retention job now leaves the listing changes the relisting job reads
in `health_monitor_events`. `lib/data-retention.ts` still deletes them after
180 days. Records already deleted cannot be restored.

This also lets one kind of tool back on sale that was held before. A tool the
quality floor quarantined once, with no vendor-terms record, was held once the
event was deleted at 30 days. With promotion enforcement on, it can now be
relisted automatically, x402 included, for up to 180 days if it passes the other
checks. That follows the rule in `lib/capability-promotion.ts` (a missing record
alone does not stop its recovery). If it is not wanted, that exemption needs its
own time limit there.

Still open: after 180 days such a tool reads as never listed again. A takedown
that must last longer needs `deactivation_reason` set on the tool, or a
separate decision on how long to keep the record.
