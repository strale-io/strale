Intent: let several tools share one reviewed engine, each tool being a settings file with no code in it and no claim of its own about the figure.

# 2027-01-01: tool families

## How to add a tool

1. Write `apps/api/src/families/eurostat/tools/<slug>.yaml`. Copy a neighbour. It holds the publisher's codes, a short name, the question, search tags and known answers. The known answers must be read from the publisher, at the address in `seen_at`, and there must be one for every option of a choice.
2. `npm run families:gate -- --live --slug <slug>` asks the publisher what is not recorded yet, slowly, keeps its answers, and prints the tool's card.
3. Someone who did not write the settings compares the card with the publisher's own pages and opens the `seen_at` addresses. If it is right they run `npm run families:gate -- --slug <slug> --read-by "<agent or session, with its id>" --says "<what the figure is, in their own words>"`. That keeps the reading in `eurostat/readings/<slug>.yaml`.
4. `npm run families:gate -- --batch` writes the manifest, the line in the terms record and the line in the pending releases.
5. Add the slug to `apps/web/src/content/search-titles.ts`, with a title or `null` for its plain name. The website's tests ask for it.
6. `npm run families:check` is what CI runs.

Never edit a generated manifest: change the settings and run `npm run families:build`.

## Where the words come from

The description, unit, period and definition are put together from the names in the publisher's recorded answers. A settings file cannot state them. Its name, question, search tags and limitations are checked against those names: nothing live or current, no other period, unit, group of people or tax treatment.

A limitation often needs more than the names say. It may then quote the table's explanatory page in `source_says`. The page must be saved unchanged in `capabilities/__fixtures__/eurostat/`, under the file name in the address that the recorded answers give for it. The gate looks each quote up in it. Only whole sentences count, one per line, because a clipped one can say the opposite. Lists and tables cannot be quoted. A heading, or a line with no full stop, belongs to the sentence after it and is quoted with it. The gate lets that one limitation use the quoted words and numbers. The card shows the quotes under our sentence. Customers see only our sentence. Sentences that the engine's own wording rests on are in `EXPLAINED` in `eurostat/wording.ts`, and are checked and shown the same way. What an amount of money is per must be in one of them, when the names do not say it.

A choice is always named in the description, with what a caller gets without choosing. Only a default that is everything goes unsaid. A split in the title that the tool does not offer is replaced by what the tool covers, such as "all education levels". A title about two things, such as "bed-places and bedrooms", names only the one the tool gives. Only the pairs listed as `PAIRS` in `eurostat/wording.ts` are shortened; any other title stays whole. When the text does not fit in 160 characters the tool is refused, never shortened by leaving one of these out. `PLAINER` in `eurostat/wording.ts` holds the few shorter phrases we use for Eurostat's own.

Eurostat's names for hourly labour cost say only "Euro". "Per hour worked" is on the table's explanatory page, which is saved in `capabilities/__fixtures__/eurostat/`. The engine keeps a short list of such tables, and refuses an amount of money without a "per what".

## The second reading is required, and here is why

Code compares words. It cannot tell:

- whether a question made of allowed words means what the table means. Words the check does not know are let through in a question;
- whether a figure is real, if the same invented figure is in both the settings and the recording;
- whether two tables with different titles measure the same thing;
- whether our own sentence turns the quoted one around, such as "does cover" for "does not cover". The card shows both;
- whether a quoted sentence is about this figure. A true, whole sentence about something else on the page passes. Read the text around each quote on the page itself;
- whether the reader is someone else. The reading names the session or agent that did it, so the review of the pull request can check that, and must.

Any change to the settings, the recording or the card, the price included, voids the reading.

## Known limits

- A Eurostat table must be on the curated list in `capabilities/lib/eurostat.ts`, with an audit. `lc_lci_lev` was added for the labour cost tool, which also opens it to `eurostat-data`.
- A new unit code needs one line in `eurostat/wording.ts`. A title too long for the description is refused until the template can shorten it.
- A price over 100 cents is refused as a likely typing mistake.
- Two batches in parallel conflict in the terms record and the pending releases. Merge one, then run `npm run families:build`.
- A settings file the gate turns down keeps CI red until it is fixed or removed.

## Left for later

- `/v1/capabilities` has no pages. Hundreds of family tools would make that list megabytes larger.
- Many tools on one subject can crowd others out of search results. Nothing groups them yet.
