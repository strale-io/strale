Intent: run the overdue weekly-failed-calls job (docs/company/RECURRING.yaml).

# Weekly failed paid calls, 2026-12-23

Read from the daily failure digests of 21, 22 and 23 December. No production database access.

Failed paid attempts over seven days went from 1,037 (21 December) to 888 to 777 of 6,222 (12.5%). None were billed.

## Whose failure

| Finding | Owner | What happened |
|---|---|---|
| `address-geocode`, 77 calls: "limited to about one per second" | Ours, already fixed | The limit went away with Nominatim on 2026-12-22 (#1250). The count leaves the seven-day window by 2026-12-29 |
| `translate` and `image-to-text`, 18 calls: our own AI account | Ours, no recurrence seen | Counts only fall from digest to digest, and the logs from 2026-12-22 19:00Z to 2026-12-23 18:46Z hold no credit-balance error |
| "Service temporarily unreachable", 29 calls in four page tools, counted as unclassified | Ours, fixed here | `lib/sanitize.ts` rewords dropped connections, and the rewording had no rule. They now count as `upstream`, like the raw text |
| `url-to-text`, `meta-extract`, `tech-stack-detect`, `link-extract`: site refused | The target's | Left alone |
| `uptime-check` 15 and `url-to-text` 12: a site on our terms blocklist | Our rule (DEC-20261023-A) | Kept |
| `dns-lookup`, 38 time-outs | Not settled | The same 38 in all three digests, so one burst before 21 December. Look again if the number grows |
| `page-speed-test`, 17 time-outs | Ours | The tool is moving to our own Lighthouse (#1307). Compare after that is live |

## Access rules

"Too many redirects" is not among the top patterns, so the redirect limit stays at three. No rule changed.

## Next

- Read the digest again by 2026-12-30: the first two rows should be gone.
- Still overdue: `weekly-review`, `weekly-free-callers`, `budget-ledger`, `daily-run`.
