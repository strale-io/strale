Intent: fix four code-side privacy findings from Google round-2 reports (log params leak, digest_snapshots emails, drip to closed accounts, auto top-up card retention).

- Logging: `log-scrub.ts` (shared by log.ts and log-sink.ts) strips `params:` tails, adds sk-ant-/re_/whsec_ shapes; `safeError`/`describeError` unwrap DrizzleQueryError; app.onError uses it.
- Digest: prompt gets domain counts; snapshot stores no addresses; `digest_snapshots` purged at 30 days in data-retention.ts.
- Activation drip skips `deleted_at` / `@deleted.local`.
- Auto top-up: failed-charge switch-off clears the saved card and detaches at Stripe.
- Open: legacy digest_snapshots rows (<=30 days) still hold addresses and account closure does not scrub them; Privacy wording left to the founder.
