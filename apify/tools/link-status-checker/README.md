## What is Bulk Link Checker?

**Bulk Link Checker tells you which links work, which are broken and where each one redirects.** Paste a list of addresses and get one clear row for each: the verdict, the HTTP status code, every redirect step and the final address. It can also read each page and test the links on it, and it lists the broken ones with their link text so you can find them.

Use it after a site move, before a campaign goes out, or every week on the pages that matter to you.

## What can it do?

- Check up to **1,000 addresses** in one run.
- Show the whole **redirect chain**, and point out chains that are too long or mix http with https.
- Find **broken links on each page**: up to 100 links per page, with the link text and the reason.
- Tell a broken link from a site that only refuses automated visits, so you don't repair links that work.
- Run on a schedule, through the Apify API or from tools such as Make, Zapier and n8n, like every Actor.

## How to check links in bulk

1. Open the **Input** tab and paste your addresses, one per line.
2. Leave **Also check the links on each page** on, or switch it off if you only need the addresses themselves.
3. Click **Start**, then read the table or download it as JSON, CSV or Excel.

## Input

| Field | What it is |
|---|---|
| Web addresses (`urls`) | The addresses to check, up to 1,000. Duplicates are checked once. |
| Also check the links on each page (`check_links`) | On by default. Off is faster. |

```json
{ "urls": ["https://shop.example", "http://www.shop.example/old", "https://shop.example/missing"], "check_links": true }
```

## Output

This is from a run on our own test shop.

| Address | Verdict | HTTP status | Redirects | Final address | Broken links | Links found |
|---|---|---|---|---|---|---|
| https://shop.example | working | 200 | 0 | https://shop.example/ | 2 | 5 |
| http://www.shop.example/old | working | 200 | 3 | https://www.shop.example/new | 0 | 0 |
| https://shop.example/missing | broken | 404 | 0 | https://shop.example/missing | | |

The first row in full:

```json
{
  "input_url": "https://shop.example",
  "status": "ok",
  "verdict": "working",
  "status_code": 200,
  "final_url": "https://shop.example/",
  "redirect_count": 0,
  "redirects": [],
  "issues": [],
  "uses_https": true,
  "response_ms": 31,
  "links_found": 5,
  "links_working": 2,
  "links_broken": 2,
  "links_not_checked": 1,
  "broken_links": [
    { "url": "https://shop.example/missing", "anchor_text": "Sails", "occurrences": 1, "is_external": false, "status_code": 404, "detail": "The page does not exist (HTTP 404).", "redirects_to": null },
    { "url": "https://gone.example/", "anchor_text": "Old partner", "occurrences": 1, "is_external": true, "status_code": null, "detail": "The host name does not exist or has no address.", "redirects_to": null }
  ],
  "links_not_checked_reasons": [
    { "reason": "robots_disallowed", "count": 1, "detail": "The site's robots.txt does not allow automated requests to this address." }
  ],
  "links_note": null,
  "checked_at": "2027-01-01T12:13:16.940Z",
  "duration_ms": 363
}
```

### The verdicts

| Verdict | Meaning |
|---|---|
| `working` | The address ends at a page or file that opens. |
| `broken` | The page does not exist (404) or was removed (410). |
| `server_error` | The server answered with an error of its own (5xx). |
| `access_refused` | The site asks for a login or refuses automated visits. People may still be able to open it. |
| `too_many_redirects` | The address keeps redirecting. |
| `not_followed` | It leads to a site that this tool does not open. |
| `other` | Any other answer; see the status code. |

## How much does it cost to check links in bulk?

You pay for each address on your list that was checked and has a verdict, and a broken link is a verdict too. The links found on a page cost nothing extra. **Addresses that could not be checked are not charged**, for example when the host name does not exist or the site did not answer. The **Pricing** tab shows the current price. If you give a run a spending limit, it stops there and lists the addresses it did not start.

## FAQ

### Why were some links not checked?

To be polite to other sites there is a limit per page: 100 links, of which 60 on the page's own site and 15 on any other one. Links that a site's robots.txt closes, and links to sites whose terms forbid automated access, are not tested either. `links_not_checked_reasons` gives the numbers.

### Does it crawl my whole site?

No. It checks the addresses you send and the links on those pages. To check a whole site, send all its addresses, for example from its sitemap.

### How does it treat robots.txt?

For each address on your list it sends one plain request per redirect step and looks only at the status. A page is read for its links only if the site's robots.txt allows it (its name there is `StraleBot`). It does not log in and does not get around blocks.

### Does it see links that are added with JavaScript?

No. It reads the HTML as the server sends it.

### Something looks wrong?

Open an issue in the **Issues** tab with the address and what you expected.
