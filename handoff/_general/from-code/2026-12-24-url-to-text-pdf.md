Intent: let `url-to-text` return the text layer of a PDF at its present price, with no AI and no paid call.

Branch `claude/url-to-text-pdf`.

What changed:

- `url-to-text` reads a PDF (by content type or by its first bytes) up to 16 MiB, 100 pages and
  50,000 characters. The answer carries `source_type: "pdf"`, `page_count`, `pages_read`,
  `pages_without_text` and `truncated`. Web page answers are unchanged.
- Scans, password-protected, copy-protected, damaged, oversized and too-heavy PDFs are refused,
  uncharged. A scan is pointed to `document-ocr` and `pdf-extract`.
- `url-to-markdown` still refuses PDFs and now points at `url-to-text`.

How it is kept safe (`apps/api/src/capabilities/lib/pdf-text.ts`): the parser (`unpdf`, MIT, a packaged
Mozilla pdf.js, pinned at 3.1.0) runs in its own child process, the way `document-ocr` runs its tools:
memory and CPU limits from `prlimit`, an 8 second kill, the unprivileged OCR user, an empty
environment, and Node's permission model. One PDF is read at a time, with a short queue. It does not use
the HTML converter's worker thread, so it does not depend on PR #1318.

Open:

- One reader for the whole service: many PDFs at once give some callers a "busy" refusal. Raise the
  number only after watching memory in production.
- `packages/strale-capabilities/capabilities.json` gets the new description at its next release.
- After the deploy: one lookup of a text PDF and one of a scan, and check memory.
