Intent: fix ten wrong-answer defects found by the Google capability audit (batch a2).

Fixed: phone-type-detect (libphonenumber-js/max, fixture now mobile), dependency-audit (truncated/declared/audited fields + limitation), vat-validate CH (unreadable UID answer throws, unbilled), mx-lookup (DMARC from _dmarc.<domain>), invoice-extract and resume-parse (PDF base64 sent as document block), us-company-data-cobalt (empty results -> found:false, exact-name match preferred), belgian-company-data (missing status -> null; manifest reliability common), polish-company-data (manifest narrowed to KRS number), cron-explain (timezone not applied; says so), youtube-summarize (timestamps removed from output and manifest).

Tests: apps/api/src/capabilities/capability-answers-a2.test.ts (12 of 17 fail on old code).
Next action: master opens the PR; no program track change.
