# pdf-extract says what is wrong with a file (2026-12-27)

- When the model API answers HTTP 400 because a file is not a readable PDF, is password protected or is
  too long, the caller now gets an unbilled input refusal that names the field and what to change.
  Any other error passes through unchanged. Code: `unreadablePdfRefusal` in
  `apps/api/src/lib/unreadable-pdf.ts`.
- invoice-extract, contract-extract, resume-parse and annual-report-extract also send files to the
  model and still pass its error on.
- Next action: none.
