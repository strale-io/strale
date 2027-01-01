## What is Tech Stack Detector?

**Tech Stack Detector finds out what websites are built with.** Give it a list of addresses and you get the technologies behind each one: content system, shop software, analytics, payment provider, hosting, CDN, email provider and more. Every find comes with its evidence, and with the version where the site shows one.

Use it to sort leads by the software they use, to see what your competitors run, or to keep an inventory of your own sites.

## What can it do?

- Check up to **1,000 websites** in one run, ten at a time.
- Recognise almost 400 technologies from the page's HTML, its response headers and the domain's DNS records.
- Show **why** it thinks so: each technology has its evidence and a confidence of high, medium or low.
- Give one row per address, failed ones too, so your list stays complete.
- Run on a schedule, through the Apify API or from tools such as Make, Zapier and n8n, like every Actor.

## How to check what a website is built with

1. Open the **Input** tab and paste your websites, one per line. `example.com` works as well as a full address.
2. Click **Start**.
3. Read the table, or download it as JSON, CSV or Excel.

## Input

| Field | What it is |
|---|---|
| Web addresses (`urls`) | The websites to check, up to 1,000. Duplicates are checked once. |

```json
{ "urls": ["https://shop.example", "https://shop.example/missing"] }
```

## Output

This is from a run on our own test shop. The second address does not exist, so it was not charged.

| Address | Status | Technologies | Count | Error |
|---|---|---|---|---|
| https://shop.example | ok | Nginx, PHP, Google Analytics, WordPress, WooCommerce, Stripe, Google Workspace, SendGrid, Cloudflare DNS | 9 | |
| https://shop.example/missing | failed | | | The page does not exist. (HTTP 404) |

The first row in full, with three of the nine technologies:

```json
{
  "input_url": "https://shop.example",
  "status": "ok",
  "final_url": "https://shop.example/",
  "technology_count": 9,
  "technology_names": "Nginx, PHP, Google Analytics, WordPress, WooCommerce, Stripe, Google Workspace, SendGrid, Cloudflare DNS",
  "technologies": [
    { "name": "WooCommerce", "category": "ecommerce", "version": "9.4.2", "confidence": "high", "evidence": "HTML content pattern" },
    { "name": "Nginx", "category": "hosting", "version": "1.24.0", "confidence": "high", "evidence": "HTTP header server" },
    { "name": "Google Workspace", "category": "email", "version": null, "confidence": "high", "evidence": "DNS MX record aspmx.l.google.com" }
  ],
  "by_category": { "ecommerce": ["WooCommerce"], "hosting": ["Nginx"], "email": ["Google Workspace"] },
  "dns_status": "ok",
  "checked_at": "2027-01-01T12:12:12.014Z",
  "duration_ms": 272
}
```

## How much does it cost to check a website's tech stack?

You pay for each address that was checked and has a result. **Addresses that fail are not charged.** The **Pricing** tab shows the current price. If you give a run a spending limit, it stops there and lists the addresses it did not start.

## FAQ

### What can it not see?

It reads the page as the server sends it, without running its scripts. Software that only appears after scripts have run, or that leaves no trace in public, is not found. An empty result means nothing was recognised, not that nothing is used.

### Which pages are not opened?

It opens public pages only and identifies itself. It follows a site's robots.txt (its name there is `StraleBot`), stops at logins, blocks and bot checks, and never opens sites whose terms forbid automated access or addresses inside a private network. Each of these gives a row with the reason.

### Is one address the whole site?

No. Each address is one page. The home page usually shows the most; add a shop or checkout page to see more.

### Something is missing or wrong?

Open an issue in the **Issues** tab with the address and the technology you expected.
