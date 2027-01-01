## What is Page Speed Audit?

**Page Speed Audit measures how fast your pages load and tells you what to fix first.** It opens each page in a real Chrome browser, as a phone or as a desktop computer, and gives a score from 0 to 100, the main loading times and a list of fixes with the time each could save.

Use it to compare the pages of a site, to check a new release, or to follow your speed from week to week.

## What can it do?

- Measure up to **200 pages** in one run, as a **phone** or a **desktop**.
- Report the Core Web Vitals that can be measured in a test, **Largest Contentful Paint** and **Cumulative Layout Shift**, and also First Contentful Paint, Total Blocking Time, Speed Index and server response time.
- List the **fixes that save the most time** first.
- Measure one page at a time, so that pages do not slow each other down.
- Run on a schedule, through the Apify API or from tools such as Make, Zapier and n8n, like every Actor.

## How to test the speed of many pages

1. Open the **Input** tab and paste your pages, one per line.
2. Choose **Phone** or **Desktop**.
3. Click **Start**. A page takes about 5 to 10 seconds, a heavy one up to a minute.

## Input

| Field | What it is |
|---|---|
| Web addresses (`urls`) | The pages to measure, up to 200. Duplicates are measured once. |
| Device (`device`) | `mobile` (the default) or `desktop`. |

```json
{ "urls": ["https://shop.example", "https://shop.example/missing"], "device": "mobile" }
```

## Output

This is from a run on our own test shop. The second address does not exist, so it was not charged.

| Page | Score | Grade | LCP (ms) | CLS | TBT (ms) | Server (ms) | Error |
|---|---|---|---|---|---|---|---|
| https://shop.example | 99 | A | 1639 | 0 | 0 | 7 | |
| https://shop.example/missing | | | | | | | This could not be opened as a web page, so it was not scored. It may be missing, empty or a file. |

The first row, with the longer descriptions left out:

```json
{
  "input_url": "https://shop.example",
  "status": "ok",
  "final_url": "https://shop.example/",
  "device": "mobile",
  "performance_score": 99,
  "grade": "A",
  "largest_contentful_paint_ms": 1639,
  "first_contentful_paint_ms": 1639,
  "cumulative_layout_shift": 0,
  "total_blocking_time_ms": 0,
  "speed_index_ms": 1639,
  "server_response_ms": 7,
  "opportunities": [{ "title": "Render-blocking requests", "savings_ms": 800 }],
  "diagnostics": [{ "title": "Render-blocking requests", "value": "Est savings of 780 ms" }],
  "measured_with": {
    "tool": "Lighthouse 13.9.1",
    "browser": "Chrome 158",
    "simulated_device": "simulated phone (412x823 screen, slow 4G, 4x slower processor)"
  },
  "warnings": [],
  "checked_at": "2027-01-01T12:12:18.647Z",
  "duration_ms": 4950
}
```

## How much does it cost to test page speed in bulk?

You pay for each page that gets a score. **Pages without a score are not charged.** The **Pricing** tab shows the current price. If you give a run a spending limit, it stops there and lists the pages it did not start.

## FAQ

### Why does the score change from run to run?

Loading times are never exactly the same, and the test runs on a shared cloud machine. A few points up or down mean nothing, and a page with much JavaScript can move more than that. Compare pages within one run, or look at several runs over time.

### Is this what my visitors experience?

It is a test: one visit, with a simulated device and connection. Real visitors have other devices, connections and distances to your server. It shows what slows a page down, not what each visitor sees.

### Which tool does the measuring?

The open-source tool Lighthouse, in Google Chrome. This Actor is not made, run or endorsed by Google.

### Which pages are not measured?

It opens public pages only and identifies itself. It follows a site's robots.txt (its name there is `StraleBot`), stops at logins, blocks and bot checks, and never opens sites whose terms forbid automated access or addresses inside a private network. A page that is still loading after the time limit gets no score, because half a page would look faster than it is. Each of these gives a row with the reason.

### Something looks wrong?

Open an issue in the **Issues** tab with the page and what you expected.
