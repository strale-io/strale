## What is Website Health Audit?

**Website Health Audit checks the basics of every page on your list and tells you what to repair.** In one visit it looks at search basics, accessibility basics, security headers, the certificate, robots.txt and the server's response. You get a score from 0 to 100 and a list of problems, the most important first, each with its fix.

Use it to check client sites before a meeting, to compare the sites you look after, or to hear about a certificate before it runs out.

## What can it do?

- Check up to **1,000 pages** in one run.
- **Search basics**: title, description, main heading, alt texts, canonical address, Open Graph, structured data, sitemap.
- **Accessibility basics**: alt texts, heading order, landmarks, link texts, page language, zoom on phones.
- **Security**: the six most important security headers, HTTPS, and the days left on the certificate.
- **Response**: status, response time, size and redirects.
- Run on a schedule, through the Apify API or from tools such as Make, Zapier and n8n, like every Actor.

## How to audit many web pages at once

1. Open the **Input** tab and paste your pages, one per line.
2. Click **Start**.
3. Read the table, or download it as JSON, CSV or Excel.

## Input

| Field | What it is |
|---|---|
| Web addresses (`urls`) | The pages to check, up to 1,000. Duplicates are checked once. |

```json
{ "urls": ["https://blog.example", "https://shop.example/missing"] }
```

## Output

This is from a run on our own test sites. The second address does not exist, so it was not charged.

| Page | Score | Search | Accessibility | Security headers | Problems | Error |
|---|---|---|---|---|---|---|
| https://blog.example | 67 | 65 | 95 | 70 | 9 | |
| https://shop.example/missing | | | | | | The page does not exist. (HTTP 404) |

The first row, with two of the nine problems:

```json
{
  "input_url": "https://blog.example",
  "status": "ok",
  "final_url": "https://blog.example/",
  "overall_score": 67,
  "search_score": 65,
  "accessibility_score": 95,
  "security_headers_score": 70,
  "issue_count": 9,
  "issues": [
    { "area": "certificate", "priority": "high", "issue": "The certificate ends in 8 days", "fix": "Renew it, and check that automatic renewal works" },
    { "area": "search", "priority": "high", "issue": "Missing meta description", "fix": "Add a meta description between 120-160 characters" }
  ],
  "search": { "title": "How to splice a rope | Harbour Shop blog", "title_length": 40, "h1_count": 1, "images": 1, "images_without_alt": 0 },
  "accessibility": { "problems": [{ "rule": "WCAG 1.4.10 - Reflow", "description": "No viewport meta tag found" }] },
  "security_headers": { "grade": "C", "missing": ["x-frame-options", "referrer-policy", "permissions-policy"] },
  "certificate": { "valid": true, "issuer": "Local Test CA", "valid_to": "2027-01-10T00:00:00.000Z", "days_left": 8 },
  "robots_txt": { "exists": true, "blocks_all_crawlers": false, "sitemaps": ["https://blog.example/sitemap.xml"] },
  "response": { "status_code": 200, "response_ms": 8, "html_bytes": 1009, "redirects": 0, "https": true },
  "needs_javascript": false,
  "not_checked": [],
  "checked_at": "2027-01-01T12:13:18.399Z",
  "duration_ms": 53
}
```

### How the score is made up

The overall score is the average of the search, accessibility and security header scores. It loses 20 points without HTTPS, 10 when the certificate ends within 14 days and 10 when the server takes more than 2 seconds to answer. Anything that could not be checked is listed in `not_checked` and does not count.

## How much does it cost to audit a page?

You pay for each page that was checked and has a score. **Pages that fail are not charged.** The **Pricing** tab shows the current price. If you give a run a spending limit, it stops there and lists the pages it did not start.

## FAQ

### Is this a full accessibility or security test?

No. It finds common problems that can be read from the page and its headers. A high score does not show that a page meets WCAG or the law, or that a site is secure. Colour contrast, keyboard use and anything behind a login need a test by a person.

### Does it look at the whole site?

Each address is one page. Add more addresses to check more pages.

### What about pages built with JavaScript?

The HTML is read as the server sends it. If it is almost empty, `needs_javascript` is true, and the search and accessibility findings describe that empty page.

### Which pages are not opened?

It opens public pages only and identifies itself. It follows a site's robots.txt (its name there is `StraleBot`), stops at logins, blocks and bot checks, and never opens sites whose terms forbid automated access or addresses inside a private network. Each of these gives a row with the reason.

### Something looks wrong?

Open an issue in the **Issues** tab with the page and what you expected.
