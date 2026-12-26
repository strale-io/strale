Intent: a person's unpublish of a tool counts, also when something else had already hidden it.

`POST /v1/internal/capabilities/:slug/unpublish` answered `already_hidden` and recorded nothing. A tool that the quality floor had hidden therefore still read as a floor quarantine, and the capability-promotion job could list it again after its green week.

The route now records every unpublish the same way (with `details.already_hidden` when the tool was hidden). The job then flags the tool for a person. The response is unchanged, and publish works as before.

## Open

An unpublish, of a hidden or a visible tool, is not a permanent takedown. Not changed here:

- The hold lasts as long as the record: 30 days, or 180 with #1410. Repeating the unpublish renews it.
- `lib/vendor-control-tower.ts` puts back the visibility from before its own suspension, without looking at the record.
- Unpublish leaves `x402_enabled` set, so the quality floor can still quarantine the tool. That newer event hides the unpublish from the promotion job.

Suspend is the lasting way to keep a tool off sale: the promotion job never considers a suspended tool. It has its own effects: after 30 days suspended, `jobs/invariant-checker.ts` deactivates the tool and every active solution that uses it. And a tool the vendor control tower has already suspended comes back when that suspension ends.
