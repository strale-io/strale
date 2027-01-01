Intent: make the tools for jobs that buyers already pay for easy to find on x402 lists, and give more per call at the same price.

- x402 listings name the job: `resource.serviceName` is now the tool's name ("Weather Forecast by Strale") instead of "Strale" on every entry, with the buyer's words as tags. Both live in `apps/api/src/lib/x402-listing-words.ts`. Ten tools got a reviewed sample request, and the screenshot tool no longer trips the filter for screening tools, so eleven more tools carry one.
- `weather-lookup`: an hourly forecast (24 hours by default, up to 48 with `hours`), pressure, cloud cover, dew point and UV index for now, and a position written as text.
- `url-to-text`: `format` main_text or markdown gives the main content only; `start` reads on past 50,000 characters, and the answer says when there is more. Character references and older character sets are decoded properly. A caller who sends only `url` gets the same text as before apart from that.
- `google-search`: `site` and `time_range` filters, related searches and the website of each result. Still one search per call.
- No price, length limit or browser code changed. The three descriptions reach the website and the API from the manifests at the next start; the package copy waits in `docs/release/pending-tool-releases.yaml`.
- Not checked: the two new google-search filters against the real search service (no paid call was made). How lists rank the new names shows only after they read the tools again.
- Open: should `url-to-text` give the main content by default? It would be better for most callers, but it changes what today's callers get.
