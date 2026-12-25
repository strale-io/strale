Intent: let `url-to-text` return the text layer of a PDF at its present price, with no AI and no paid call.

Branch `claude/url-to-text-pdf`.

What changed:

- `url-to-text` reads a PDF (by content type or by its first bytes) up to 16 MiB, 100 pages and
  50,000 characters. The answer carries `source_type: "pdf"`, `page_count`, `pages_read`,
  `pages_without_text`, `pages_incomplete` and `truncated`. Web page answers are unchanged.
- Scans, password-protected, copy-protected, damaged, oversized and too-heavy PDFs are refused,
  uncharged. A scan is pointed to `document-ocr` and `pdf-extract`.
- A page that fails, a font that does not load and a part of a page that is skipped are counted in
  `pages_incomplete` and set `truncated`. The parser only warns about most of these, so the child listens
  for its warnings; the tests fail if a new version words them differently.
- Filled text and choice fields and free-text notes are added after their page's text, once when the page
  already prints the value in the same place. Hidden and password fields are left out.
- Also counted in `pages_incomplete`: characters that could not be decoded, Arabic or Hebrew letters stored
  one by one from the left (five in a row, each to the right of the last), and every page of a form that
  exists only as XFA. An XFA form whose text is only Adobe's "Please wait" page is refused.
- Two exceptions to those counts, both on purpose. One symbol-font character (U+F000-F0FF) on its own is
  how LibreOffice exports the Symbol and Wingdings bullets of a Word file, so only two in a row count. An
  XFA form that also has ordinary fields is not counted: the IRS W-9 is one, and its text and fields are read.
- Chinese, Japanese and Korean text in standard character maps is read: `apps/api/assets/pdf-cmaps/`
  holds pdf.js's maps, which `unpdf` leaves out. Copy them again when `unpdf` moves to another pdf.js.
- `url-to-markdown` still refuses PDFs and now points at `url-to-text`.

How it is kept safe (`apps/api/src/capabilities/lib/pdf-text.ts`): the parser (`unpdf`, MIT, pinned at
3.1.0; it bundles Mozilla pdf.js and image decoders under their own licences) runs in its own child
process, the way `document-ocr` runs its tools: 320 MiB of memory and 4 seconds of processor time from
`prlimit`, a kill after 7 seconds, the unprivileged OCR user, an environment with only a search path, and
Node's permission model. One PDF is read at a time, with a short queue. It does not use the HTML
converter's worker thread, so it does not depend on PR #1318.

Checked by hand on 31 different documents (terms, standards, IRS files, an Arabic government decree, our
own design exports): none is counted as incomplete. Arabic and Hebrew exported by LibreOffice, and Hebrew printed by
Chrome, are not taken for reversed text; Arabic and Persian printed by Chrome are.

Open:

- A scan with a printed stamp passes as text and the answer holds only the stamp; the limitation says so.
  Counting such pages would mean decoding every page's images.
- Chrome's own print header can hold one character the parser cannot decode (the colon in the time, with
  some fonts). That page is then counted, although its body is complete.

- One reader for the whole service: many PDFs at once give some callers a "busy" refusal. Raise the
  number only after watching memory in production.
- `packages/strale-capabilities/capabilities.json` gets the new description at its next release.
- After the deploy: one lookup of a text PDF and one of a scan, and check memory.

The known answer for the web page also asks for the word "Strale" in the text and the title. Without that, once `language` and `meta_description` were no longer guaranteed, it passed on an emptied page (`upstream-replay-contract.test.ts` caught it; receipt `archive/receipts/2026-12-24-test-run-url-to-text-pdf-round-2-replay.json`).
