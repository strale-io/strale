## What is Web Page to Markdown?

**Web Page to Markdown turns web pages into clean text that people and AI models can read.** Send a list of addresses and get the main text of each page as Markdown, with its headings, lists, links and code. Menus, banners and footers are left out.

Use it to give an AI assistant the pages it should answer from, to fill a search index (RAG), or to keep articles in your notes.

## What can it do?

- Convert up to **1,000 pages** in one run.
- Find the **main text** of a page and leave the rest out.
- Keep **links and pictures with their complete address**, or drop them if you only want text.
- Tell you when a page was cut off or had no readable text, so nothing goes missing without a word.
- Run on a schedule, through the Apify API or from tools such as Make, Zapier and n8n, like every Actor.

## How to convert web pages to Markdown

1. Open the **Input** tab and paste your pages, one per line.
2. Choose whether to keep links and pictures.
3. Click **Start**, then download the rows as JSON, CSV or Excel, or read them through the API.

## Input

| Field | What it is |
|---|---|
| Web addresses (`urls`) | The pages to convert, up to 1,000. Duplicates are converted once. |
| Keep links (`include_links`) | On by default. Off keeps only the link text. |
| Keep pictures (`include_images`) | On by default. |

```json
{ "urls": ["https://blog.example", "https://shop.example/missing"], "include_links": true, "include_images": true }
```

## Output

This is from a run on our own test sites. The second address does not exist, so it was not charged.

| Page | Title | Words | Cut off | Error |
|---|---|---|---|---|
| https://blog.example | How to splice a rope \| Harbour Shop blog | 109 | no | |
| https://shop.example/missing | | | | The page does not exist. (HTTP 404) |

The first row in full:

```json
{
  "input_url": "https://blog.example",
  "status": "ok",
  "final_url": "https://blog.example/",
  "title": "How to splice a rope | Harbour Shop blog",
  "word_count": 109,
  "markdown": "A splice joins two rope ends without a knot. It keeps most of the strength of the rope, and it runs through a block where a knot would catch.\n\n## What you need\n\n-   A fid to open the strands\n-   Tape for the loose ends\n\n## Step by step\n\nUnlay about ten turns of each rope and tape every strand. Put the two ends together so that the strands lie between each other, then tuck each one under the strand next to it. Work against the lay, and make at least five tucks on each side.\n\nNew to ropes? Read [our page about knots](https://blog.example/knots) first.\n\n![A finished splice](https://blog.example/splice.jpg)",
  "main_content_only": true,
  "truncated": false,
  "checked_at": "2027-01-01T12:12:08.088Z",
  "duration_ms": 1866
}
```

## How much does it cost to convert a page to Markdown?

You pay for each page that was converted. **Pages that fail or hold no readable text are not charged.** The **Pricing** tab shows the current price. If you give a run a spending limit, it stops there and lists the pages it did not start.

## FAQ

### Does it work on pages built with JavaScript?

Only if the text is in the HTML that the server sends, as it is on most articles, documentation and shop pages. A page that is empty until its scripts have run gives a `no_readable_text` row and is not charged.

### How long can a page be?

The Markdown holds up to 50,000 characters per page. A longer page is cut there and `truncated` is true. Pages with more than 8 MB of HTML are not read.

### What happens to tables?

The text of every cell is kept, one below the other, but not as a table.

### Where is the main heading?

When a page's main heading repeats its title, it is in `title` and not in the text.

### May I use the text?

The text belongs to whoever published the page. Check their terms before you publish it again or train on it.

### Which pages are not opened?

It opens public pages only and identifies itself. It follows a site's robots.txt (its name there is `StraleBot`), stops at logins, blocks and bot checks, and never opens sites whose terms forbid automated access or addresses inside a private network. Each of these gives a row with the reason.

### Something looks wrong?

Open an issue in the **Issues** tab with the page and what you expected.
