# Publishing the tools on Apify

These steps are done by a person in [Apify's console](https://console.apify.com), because they include accepting terms and setting prices. They need no knowledge of code. Nothing is published by itself.

They follow Apify's documentation as it was on 1 January 2027 and have not been tried in the console yet. If a screen looks different, look for the button with the same meaning. If what you see is not what a step says, stop there and send a picture of the screen to whoever looks after the code.

## Once

1. **Open an account** and choose its public name. It becomes part of every tool's address in the store and is hard to change later.
2. **Read the Store publishing terms.** If Apify asks, accept them here; otherwise the click in step 9 below accepts them.
3. **Fill in billing and payment details.** Without them the prices in step 7 below cannot be set.
4. **Do Apify's identity check.** Tools can be published without it, but no money is paid out before it, and money that has waited twelve months is lost.

Builds and test runs use computing time on our own account. They can use up its prepaid usage, and then Apify pauses everything in the account. Look at **Billing** before and after the first tool.

A new account can publish **5 tools in 30 days**. So these five use up the first month.

## For each tool

Go in the order of the list [What to paste](#what-to-paste), and finish one tool before the next. In the list each tool has its own texts. Apify calls a tool an **Actor**.

### 1. Create it

- Click **Development → My Actors → Develop new → Connect Git → GitHub**. The first time, GitHub asks what Apify may see: choose only the repository `strale`.
- Pick the repository `strale`.
- You see a new Actor. It may start a build that fails. That is expected, because it does not know the folder yet.

### 2. Give it its name

- On the Actor's page, click **…** at the top right, then **Edit name or description**.
- Paste the **Unique name** from the list and click **Save**.
- You see the name at the end of the page's address in the store. Do this now: after publishing it should never change.

### 3. Point it to its folder

- Open the tab **Source**. Paste the **Git URL** from the list and save. If the page has separate fields for these, the branch is `main` and the folder is the part after the last colon.
- Under **Source → Code**, open **Build settings** and switch **Automatic builds** off. Otherwise every change in the repository gives buyers a new version that nobody has tried.
- Click **Build**. After some minutes you see that it **Succeeded**.
- Open the Actor's page again. You see its title, a description, a form with two example addresses and a long text about the tool.

### 4. Two settings

- Open the tab **Settings**. Set the **timeout** for a run to the number of seconds in the list and save.
- Do not change the memory. **Permissions** must say **Limited**.

### 5. Try it

- Click **Start** without changing the form. You see **Succeeded** and a table with two rows. Both say `ok`.
- Go back to the form, add the address `https://example.com/does-not-exist-1` and click **Start** again. You see a third row. It says `failed`, or for `link-status-checker` it says `ok` and `broken`.
- Only for `page-speed-audit`: open the run's **Log**. If it has the line "Chrome's own sandbox cannot be used on this machine", go on, but tell whoever looks after the code.

### 6. Fill in the store page

- Open the tab **Publishing → Display information**.
- Paste the **SEO title** and the **SEO description** from the list and choose the **categories**.
- Add an icon. It must be our own drawing, without another company's logo.
- Leave **Hide source files from Actor detail** ticked.
- If **Sample output** or **Output schema** is not marked as complete, stop and ask.

### 7. Set the price

Click **Publishing → Monetization → Set up monetization** and choose **Pay per event**. Apify then asks five things. The order on the screen can differ.

| Apify asks for | What to do |
|---|---|
| **Pricing** | Part of the price decision below: one price for all, or discounts for bigger plans. |
| **Primary event** | Choose an event of your own, with the name `address-checked` and the title `Address checked`. If that is not possible yet, go on and come back to this after **Additional events**. |
| **Default events** | **Remove both.** `apify-default-dataset-item` would charge for every row, failed ones too. `apify-actor-start` would charge for a run in which every address failed. Removing it gives up the first five seconds of computing time that Apify otherwise pays for in each run. |
| **Additional events** | Add `address-checked` with the title `Address checked`, if it is not there yet. |
| **Summary** | You see one event only, `address-checked`, and it is the primary event. Click **Finish monetization setup**. |

> **PRICE TO BE SET HERE**, for `address-checked`. It is the founder's decision and is not in this repository. Once a tool has paying users, its price can go up at most once a month, with 14 days' notice.

### 8. Try the price

- Click **Start** with the three addresses from step 5. On the run's page you see one `address-checked` for each `ok` row, and none for a failed one. If the run fails at once, its message says which event is wrong. If that happens, or if you see any event other than `address-checked`, go back to step 7.
- Now a run with a small spending limit. Put the two example addresses in the form, open **Run options**, set **Maximum cost per run** to the price of one address and click **Start**. You see one `ok` row and one `address-checked`, never two. The run may say **Aborted**, which is fine.
- Write down whether the other address has a row that says `not_started`, and tell whoever looks after the code. If Apify has no such field before publishing, do this right after step 9.

### 9. Publish

- Click **Publish on Store**. That click is itself agreement to Apify's publishing terms, so it is for the person who may agree to them on the company's behalf.
- In a private browser window, open `https://apify.com/` followed by the account's name, `/` and the tool's unique name. You see the tool's page.
- Within three working days the column **Publishing** under **My Actors** says **Listed**. If it says **Not listed**, open the tab **Publishing** and click **See what to fix**.

## After that

- Answer a question in the **Issues** tab within 14 days, and a request from Apify within 3 working days.
- Apify runs every tool each day with the form as it is. If more than half of those runs fail over three days, it writes an e-mail and marks the tool **Under maintenance**. Pass the e-mail on at once: a tool that stays broken for a month can be removed from the store, and it earns nothing while it is broken.
- **When a change to a tool is merged:** open it, click **Source → Build**, wait for **Succeeded** and do step 5 again. Leave automatic builds off.
- **Once a month, for `page-speed-audit`:** under **Source → Code**, open **Build options**, choose **Clean build** and do step 5 again. That way it gets a newer Chrome when Apify has one.
- Never add a link to our own site or products to a store text or an answer, never ask people we know for a review, and never write one. Apify's terms forbid it.

## What to paste

`page-speed-audit` is last because it needs Chrome and the most memory. The same texts are in each tool's `listing.json`, and a test keeps the two equal.

### Tool 1: link-status-checker

| | |
|---|---|
| Unique name | `link-status-checker` |
| Git URL | `https://github.com/strale-io/strale#main:apify/tools/link-status-checker` |
| Timeout | `7200` seconds |
| SEO title | Bulk Link Checker: Status Codes and Redirects |
| SEO description | Check many URLs at once: HTTP status, every redirect step, and the broken links on each page with their link text. One clear row for each address you send. |
| Categories | SEO tools, Developer tools |

### Tool 2: web-page-to-markdown

| | |
|---|---|
| Unique name | `web-page-to-markdown` |
| Git URL | `https://github.com/strale-io/strale#main:apify/tools/web-page-to-markdown` |
| Timeout | `7200` seconds |
| SEO title | Web Page to Markdown Converter for Many Pages |
| SEO description | Convert many web pages to clean Markdown in one run. Keeps headings, lists, links and code; leaves out menus and footers. Ready for AI prompts and RAG. |
| Categories | AI, Developer tools |

### Tool 3: tech-stack-detector

| | |
|---|---|
| Unique name | `tech-stack-detector` |
| Git URL | `https://github.com/strale-io/strale#main:apify/tools/tech-stack-detector` |
| Timeout | `3600` seconds |
| SEO title | Tech Stack Detector for Lists of Websites |
| SEO description | Find the CMS, shop software, analytics, payment, hosting and email provider behind any website. Send a list of addresses, get one row each, with evidence. |
| Categories | Developer tools, Lead generation |

### Tool 4: website-health-audit

| | |
|---|---|
| Unique name | `website-health-audit` |
| Git URL | `https://github.com/strale-io/strale#main:apify/tools/website-health-audit` |
| Timeout | `3600` seconds |
| SEO title | Website Health Audit for Many Pages at Once |
| SEO description | Audit many pages at once: search basics, accessibility basics, security headers, certificate end date, robots.txt and speed of answer, with a fix for each. |
| Categories | SEO tools, Developer tools |

### Tool 5: page-speed-audit

| | |
|---|---|
| Unique name | `page-speed-audit` |
| Git URL | `https://github.com/strale-io/strale#main:apify/tools/page-speed-audit` |
| Timeout | `18000` seconds |
| SEO title | Bulk Page Speed Test with Scores and Fixes |
| SEO description | Test the speed of many pages in one run. Real Chrome, phone or desktop: a score from 0 to 100, LCP, CLS, blocking time and the fixes that save the most. |
| Categories | SEO tools, Developer tools |
