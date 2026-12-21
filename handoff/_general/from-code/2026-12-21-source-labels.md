Intent: narrow public data_source labels that overstate what the executor does (DEC-20260822-A, narrowing only).

Changed: shipping-track and bank-bic-lookup (manifest plus startup block 0167). PR on branch claude/source-labels.
Next: recheck the block number at merge (PRs 1155 and 1153 claim 0165 and 0166); the hard-coded max-block-number assertion in startup-migrations.test.ts will conflict and needs bumping. After deploy, GET /v1/capabilities must show the new labels.
Skipped (unsure or other direction): see the PR body.
