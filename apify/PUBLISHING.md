# Publishing the tools on Apify

Nothing is published by this repository. A person does these steps in [Apify's console](https://console.apify.com), because they include accepting terms and setting prices. Checked against Apify's documentation on 1 January 2027.

## Once

1. Open an account and choose its public name. That name is in every Actor's address and is hard to change later.
2. Read and accept the **Store publishing terms**.
3. Complete Apify's identity check and add a way to be paid. Publishing works without the check up to ten Actors, but no money is paid out before it, and after twelve months unpaid money is lost.

A new account can publish **5 Actors in 30 days**, and one more for each public Actor that has paid use. So the first five use up the first month.

## For each tool

Order: `link-status-checker`, `web-page-to-markdown`, `tech-stack-detector`, `website-health-audit`, `page-speed-audit`. The last one needs Chrome and the most memory, so it is best done when the others work.

1. **Create.** My Actors → Develop new → link a Git repository. The address, with the tool's folder at the end:
   `https://github.com/strale-io/strale#main:apify/tools/<tool>`
2. **Build**, and wait until it says it succeeded. The title, description, README, forms and table come from the repository.
3. **Settings.** Set the default run timeout to `defaultRunTimeoutSecs` in the tool's `listing.json`. Leave memory as it is. Leave permissions on **Limited**.
4. **Run it** with the form as it is. It must end as Succeeded with two rows that say `ok`. Then add `https://example.com/does-not-exist-1` and run again: that row must say `failed` for every tool but the link checker, which says `broken`.
5. **Publishing → Display information.** Copy `seoTitle`, `seoDescription` and `categories` from `listing.json`. Add an icon that is our own drawing, without another company's logo.
6. **Publishing → Monetization.** Choose **Pay per event**.
   - Add the event **`address-checked`**, title "Address checked", and make it the primary event.
   - **Remove the event `apify-default-dataset-item`.** Apify adds it by itself, and it charges for every row, failed ones too. With it the tool stops at once and says so.
   - `apify-actor-start` may stay at Apify's own small amount, or be removed.

   > **PRICE TO BE SET HERE.** It is the founder's decision and is not in this repository. Apify lets a price go up at most once a month, with 14 days' notice.
7. **Run it once more.** The run's page must show one `address-checked` for every `ok` row and none for a failed one.
8. **Publish on Store.**

## After that

- Answer a question in the **Issues** tab within 14 days, and a request from Apify within 3 business days.
- Apify runs every public Actor each day with its form as it is. When more than half of those runs fail over three days, it marks the Actor **Under maintenance** and writes an e-mail. An Actor that stays broken for a month can be removed from the store, and it earns nothing while it is broken.
- After a change to a tool is merged, press **Build** again, or switch on automatic builds. Run the form once after each build.
- Never add a link to our own site or products to a store text or an answer, ask for reviews from people we know, or write one ourselves. Apify's terms forbid it.
