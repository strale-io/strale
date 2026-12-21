Intent: publish the approved manifest text of the report-only (compliance-category) tools to the production catalogue with startup-migration block 0169 (Petter, in session 2026-12-21: "compliance tool texts approved").

Done (branch `claude/publish-compliance-texts`, draft PR):
- Re-derived what differs on 2026-12-21: the sync's own `textPayload` per manifest against the public `GET /v1/capabilities/<slug>` and `GET /v1/public/ops/limitations/capabilities/<slug>`. No database read.
- Block 0169 publishes limitations for 13 slugs, output_schema for adverse-media-check, gdpr-website-check and no-bankruptcy-check, and output_field_reliability for adverse-media-check and no-bankruptcy-check. Constants are frozen, run policy once, IS DISTINCT FROM guards, no updated_at. Registered in BLOCKS, run policy and the ledger (M111 after the merge with block 0168, which took M110; known_overlaps notes added).
- Fixed adverse-media-check.yaml: #877 had left `source`'s enum [dilisense, serper] on the boolean `link_resolution_attempted`.
- Receipts: archive/receipts/2026-12-21-test-run-publish-compliance-texts-before.json (fails: wrong constant, block not registered), archive/receipts/2026-12-21-test-run-publish-compliance-texts-after.json, archive/receipts/2026-12-21-test-run-publish-compliance-texts-startup-migrations.json.

Left out:
- Already equal to production: sanctions-check, pep-check, cz-unreliable-vat-payer, domain-reputation, aml-risk-score.
- Not in the public catalogue (404), so the difference could not be shown without a DB read: uk-cop-check, us-court-search (switched off, block 0089), us-ein-match, company-status-check, invoice-counterparty-check.
- us-sec-filings-extended: being switched off in PR 1217.

Next:
- After deploy, check that `GET /v1/capabilities/<slug>` and `/v1/public/ops/limitations/capabilities/<slug>` show the new text. The next boot's `manifest-text-report-only` log should stop naming these 13 slugs.
- `apps/api/src/db/seed-limitations.ts` (a manual fresh-database seed) holds rows for adverse-media-check, beneficial-ownership-lookup, gdpr-website-check and eu-regulation-search that predate these manifests (adverse-media-check and beneficial-ownership-lookup checked; the other two not compared). It is not on the boot path and was left unchanged.
