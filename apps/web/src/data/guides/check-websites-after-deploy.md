---
slug: check-websites-after-deploy
title: "Check 20 websites after every deploy with one batch call"
description: "Run a post-deploy check across many URLs in one API call: status codes, redirects, response times and HTTPS, with one price cap and a charge only for URLs that were checked."
group: web
framework: "REST API"
language: "cURL"
tools: [url-health-check, ssl-check, page-speed-test]
steps:
  - "List the URLs that must work after a release: home page, sign-in, pricing, checkout, the API health endpoint, and the pages customers land on most."
  - "Call `POST /v1/do/batch` with `url-health-check` and one input per URL, as the last step of your deploy pipeline."
  - "Fail the pipeline, or alert, when any item has `is_up: false` or a slow `response_time_ms`."
---
After a deploy, send every URL you care about to `url-health-check` in one batch request. Each URL that is checked costs {{price:url-health-check}}; a URL that could not be checked at all is not charged. You set one ceiling for the whole batch, and the response tells you which URLs are down.

## Send the batch

Set `STRALE_API_KEY` to your API key, then run:

```bash cURL
curl -X POST https://api.strale.io/v1/do/batch \
  -H "Authorization: Bearer $STRALE_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: deploy-2026-12-20-a1b2c3" \
  -d '{
    "capability_slug": "url-health-check",
    "inputs": [
      { "url": "https://example.com/" },
      { "url": "https://example.com/pricing" },
      { "url": "https://example.com/login" },
      { "url": "https://api.example.com/health" }
    ],
    "max_total_price_cents": 100
  }'
```

Add up to 100 inputs in one batch. `max_total_price_cents` is a ceiling, not the price: if the tool's price times the number of inputs is above it, nothing runs and nothing is charged. Use the deploy's commit or build id in the `Idempotency-Key`, so a pipeline that retries the step gets the same results back instead of paying twice.

From an MCP client, the same request is the `strale_execute_batch` tool.

## Read the results

The response has a summary and one entry per input, in the order you sent them:

- `status` is `completed` when every URL was checked, `partial` when some were not, and `failed` when none were.
- `charged_cents` is what the batch cost; `released_cents` is the part of your ceiling that was not used.
- In `results`, each item has its `index`, its own `status` and, when it completed, an `output`.

In each `output`, `is_up` is true for a 2xx or 3xx status. Also read `status_code`, `response_time_ms`, `final_url`, `redirect_chain` and `ssl_valid`. A page that answers with a 500 is a completed check with `is_up: false`, and it is charged: the check worked and found a problem. A URL that times out or cannot be reached comes back as a failed item with an `error`, and is not charged.

## Know what it does not check

`url-health-check` sends a HEAD request. It does not load the page, run JavaScript or look at what the page says, so a page that returns 200 with an error message on it still reads as up. A few servers refuse HEAD requests; check those URLs another way. For certificate expiry dates, batch the domains through [SSL Check](/tools/ssl-check). For speed, run [Page Speed Test](/tools/page-speed-test) on the two or three pages that matter most; it is slower and better kept out of the blocking part of a deploy.

## Questions

### What happens if one URL hangs?

Items run five at a time inside a 90-second budget for the batch. An item that never got to start before the budget ran out comes back as `not_run` and is not charged; resend those inputs in a new batch.

### Can I run this without an account?

Batch calls use an API key and your wallet. Single calls to `url-health-check` also work over x402 without an account, one URL per request.
