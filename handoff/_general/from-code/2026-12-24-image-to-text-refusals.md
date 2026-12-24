Intent: find out why image-to-text got HTTP 400 from the AI provider, and make the tool and the failure classes answer each kind of 400 correctly.

# image-to-text: which 400 is whose

## Cause

On main before this change, one HTTP 400 text could reach the class `own_account`: "Your credit balance is too low to access the Anthropic API". A refused image never could: it became `caller_input`, or `unclassified`. So a 400 in that class means our provider account had no credit at that moment, not a bad image. Read from the code and the provider's documentation; the stored error texts and the billing history were not read.

## Changed

- `transaction-failure-taxonomy.ts`: the provider's other "no money left" answers are `own_account` too: a spend limit we set (400), `billing_error` (402) and the monthly cap (429, `enforced_spend_limit_reached`). Before, the first two were `unclassified` and the third counted against the tool. One pattern decides the class, the credit alert and the tool's own check, and it accepts only the provider's own answer: the error text must open the way its SDK writes it. The deciding field may stand anywhere in the error object, so an added or moved field does not hide it.
- `anthropic-client.ts`: the credit alert fires for those as well.
- `image-to-text.ts`: the type, the header and the size in pixels (8,000 per side) are read from the file before the paid call, for a URL as for base64. A refusal names what was sent (HEIC, AVIF, TIFF, BMP, SVG, PDF, web page, empty file) and what to send. An image served with a wrong Content-Type is now read instead of refused. An account error is never turned into a refusal of the caller's image.
- Manifest limitations say the same. The start-up text sync carries them to the database.

## Evidence

- `archive/receipts/2026-12-24-test-run-image-to-text-refusals-after.json`: the named tests on this change.
- `archive/receipts/2026-12-24-test-run-image-to-text-refusals-before.json`: six of those files run against the three source files as they are on main; the new tests fail.
- `archive/receipts/2026-12-24-test-run-image-to-text-refusals-round1.json`: the named tests after review round 1.
- `archive/receipts/2026-12-24-test-run-image-to-text-refusals-round2.json` and `…-round2-before.json`: the named tests with the field order free, and the alarm's test file against the pattern before that.
- Provider limits: platform.claude.com, pages "Vision", "Errors" and "Rate limits", read 2026-12-24.

## Not done

- `receipt-categorize`, `resume-parse` and `invoice-extract` send images the same way without these checks. The first two label every non-JPEG file as PNG, so a WebP or GIF is refused by the provider.
- Damage after the header is still found by the provider, whose 400 costs nothing and is a `caller_input` refusal here. That now includes a GIF cut off inside its first frame: the setting that lets a GIF with a damaged end through cannot tell the two apart, and a cut PNG or JPEG was already handled this way.
- Proposal, not built: shrink an image that is too large, and convert TIFF, with `sharp`, which is already a dependency. HEIC and AVIF are kept out on purpose (`resource-limits.ts`).
