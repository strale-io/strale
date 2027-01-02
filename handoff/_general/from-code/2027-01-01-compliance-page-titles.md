Intent: search titles for the pages that screen people or companies, or report a legal status. Petter approved them on 2 January 2027 (DEC-20270102-I).

- The titles are in `apps/web/src/content/search-titles-compliance.ts`; the country bundles (KYB Essentials, KYB Complete, Invoice Verify) get theirs from `apps/web/src/lib/country-bundles.ts`, which names only the checks the bundle's own description lists.
- To hold one title back, put `null` in its place: the page then keeps its plain name. That also works for a single country bundle and for the headings of `sanctions-check` and `aml-risk-score`, which need a line added.
- The product description of `enhanced-due-diligence` does not say that its register and ownership steps are UK only. The title does; the description needs an approval of its own.
- Some product descriptions promise more than the bundle does. The search descriptions here are narrower; the product descriptions are listed in the pull request and need a yes and a startup block.
