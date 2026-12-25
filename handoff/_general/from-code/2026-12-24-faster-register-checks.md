# Two register checks no longer take most of a documentation-only CI run

Measured on 900 CI runs of 18 to 24 December: `receipts:check` took a median of
90 s and `context:test` 81 s, on every run including documentation-only ones.

- `receipts:check` started three git processes and compiled the schema once per
  receipt (611 receipts, more every day). One pass over history now proves which
  receipts were added once and never changed. Any other receipt still gets the
  original per-file check.
- `context:test` asked git the same questions about the same commits for every
  test. A context now remembers those answers. It still asks about uncommitted
  changes every time.

No rule, test or threshold was relaxed.
