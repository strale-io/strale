Intent: search titles for the pages that screen people or companies, or report a legal status, kept apart so they can wait for approval on their own.

- The titles are in `apps/web/src/content/search-titles-compliance.ts`; the country bundles (KYB Essentials, KYB Complete, Invoice Verify) get theirs from `apps/web/src/lib/country-bundles.ts`, which names only the checks the bundle's own description lists.
- To hold one title back, put `null` in its place: the page then keeps its plain name.
- The product description of `enhanced-due-diligence` does not say that its register and ownership steps are UK only. The title does; the description is a separate approval.
