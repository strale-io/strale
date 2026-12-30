/**
 * Price increases and smaller free allowances, shown on /pricing. Terms section 11 promises
 * that each one is posted there, with its start date, before it starts. So a pull request that
 * raises a price adds a row here, and that row is live before the new price is.
 * This text was approved by Petter on 2026-12-28 ("Put both live").
 */
export interface PriceChange {
  /** When the change starts, as the heading shows it. */
  from: string;
  lines: { name: string; text: string }[];
}

export const PRICE_CHANGES: PriceChange[] = [
  {
    from: "1 January 2027",
    lines: [
      {
        name: "Free tools with an API key",
        text: "300 free calls a month per account. After that, each call costs the tool’s normal price.",
      },
      {
        name: "Officer PEP screening",
        text: "€0.60 per call, up from €0.25. Bundles that include it keep their current price.",
      },
    ],
  },
];
