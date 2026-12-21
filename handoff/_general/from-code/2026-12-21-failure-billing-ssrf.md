Intent: fix billed-failure and SSRF findings from the Google executor-safety audit in nine capabilities.

- startup-domain-check: owner and handle probes use safeFetch (every redirect hop checked).
- html-to-pdf: html mode sends rejectRequestPattern (everything but data:/blob:/about:) and disables scripts; manifest limitation narrowed. Not verifiable here whether the deployed Browserless honours these fields; confirm with one real call.
- uk-cop-check: 400 -> input refusal (field named by vendor message) or unbilled upstream error, vendor text never echoed; BUSINESS/PERSONAL_ACCOUNT_NAME_MATCHED -> close_match.
- social-post-generate, api-health-check (+timeout 100-30000 validated), country-economic-indicators, company-enrich, youtube-summarize, uk-filing-events (name search): upstream failures throw (unbilled).
- Tests: *.ssrf/.errors/.upstream/.input/.subresources/.renderer test files beside each capability; 28 of 31 fail on origin/main code.
- Not touched: uid-ch.ts (other lane).
