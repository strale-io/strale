# Founder approval, 2026-12-30: shipping cost estimate off sale

The rates in `shipping-cost-estimate` (EUR 0.15) have no source we can name: the 36 base prices
and the weight steps name no carrier price list, and none was found for them. Switching off a tool
that earns money is Petter's decision (DEC-20260812-A, `docs/company/CHARTER.md`).

He replied in session on 2026-12-30, Stockholm time:

- About 22:27, on what to do with the tool: **"do a screen first to see if we can find alternative
  sources. if not, take it off."**
- About 23:07, to "Should I take the shipping cost tool off sale while I check and rebuild it?":
  **"yes"**.

This is a pause, not a retirement. The tool returns when its rates have a source we can name.

Where it lands:

- The tool is in `DEACTIVATED` (`apps/api/src/capabilities/auto-register.ts`).
- Startup-migration block 0201 records the reason in the database and withholds any solution that
  has the tool as a step. No solution in the catalogue does.
- Its price is unchanged.
