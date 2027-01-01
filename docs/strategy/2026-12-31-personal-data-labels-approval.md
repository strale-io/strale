# Founder approval, 2026-12-31: personal-data label on four tools

Four tools can return personal data but were labelled as not doing so. The label is a claim a
regulator would read, so changing it is Petter's decision (`docs/company/CHARTER.md`).

He replied in session on 2026-12-31 at about 00:35, Stockholm time, to "Should I mark these four
tools as handling personal data?": **"Mark all four"**.

His words cover only marking the four tools. The kinds of data per tool and the `company-news` sample
request are the implementer's choices.

| Tool | Label | Where the data is |
|---|---|---|
| `company-news` | name | Headlines, links and pictures of news articles, which can name people |
| `lei-lookup` | name, address | The registered name and the addresses, which are a person's own for a sole trader |
| `npm-package-info` | name | The package's author |
| `pypi-package-info` | name, email | The package's author, or the author's email line when no author is given |

Where it lands:

- The four manifests, and startup-migration block 0210 for the rows already in the database.
- Records of new calls say yes and name the kinds. Records of earlier single-tool calls keep what
  they said for as long as we keep their content (90 days); after that they show the tool's label of
  today.
- Bundle records store no label and are worked out from the bundle's tools of today, earlier ones
  included. The yes or no changes for no bundle. The kinds change only for `kyb-essentials-es`,
  which gains "address".
- Prices and answers are unchanged.
- The sample request that `pypi-package-info` publishes for x402 buyers stays. `company-news` gets
  one. Both name no private person and are listed in `REVIEWED_PUBLIC_INPUT_EXAMPLES`
  (`apps/api/src/lib/x402-discovery-metadata.ts`). `lei-lookup` and `npm-package-info` had none
  before the change, and no bundle loses one.
