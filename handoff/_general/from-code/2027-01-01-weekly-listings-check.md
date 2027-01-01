Intent: find out every week, without any person or AI account, which of our listings on other sites say something untrue.

# Weekly listings check

**What it is.** `.github/workflows/weekly-listings.yml` runs every Monday at 05:23 UTC and on request.
`scripts/listings/check.mjs` reads the places in `docs/operations/distribution-registry.yaml` and
compares them with the live facts; `scripts/listings/issue.mjs` keeps one issue, "Listings to
correct". How results are named and how a place is added: `docs/operations/distribution-registry.md`.

**What makes sure it runs.** A failed run says so in the issue. `scripts/production-watch/watch.mjs`
opens its own issue when no run has succeeded for eight days, which also covers a workflow that
somebody switched off. Each place has five minutes, and its result is saved at once, so one slow
place cannot lose the others.

**What it does not check.**
- The README on PyPI: PyPI's robots.txt closes the address that gives it. Version and one-line description are checked.
- Prices of solutions: the two live addresses it reads give prices for tools only.
- Pictures, and the words on a page that only appear after its scripts have run.
- Sites that refused before, mcpservers.org and mcpmarket.com among them, are on `refused_sites` and are
  never asked.
- Places marked `read: person`. The issue lists them with the date somebody last looked.

**After merging.** Start "Weekly listings" by hand once in Actions and read the issue it opens. Until
the first run has succeeded, the missed-week alarm counts from the day the workflow was added.

**Left for somebody.** Correcting what the issue names. Two of our own files have to be corrected
before their packages are released: the "Trust & Quality" heading in
`packages/strale-capabilities/README.md`, and the tool name `swedish-company-data` in
`packages/n8n-nodes-strale/README.md`.
