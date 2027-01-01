/**
 * Price increases and smaller free allowances, shown on /pricing. Terms section 11 promises
 * that each one is posted there, with its start date, before it starts. So a pull request that
 * raises a price adds a row here, and that row is live before the new price is.
 * The text of 1 January 2027 was approved by Petter on 2026-12-28 ("Put both live"); later rows
 * follow its wording.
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
  {
    from: "1 February 2027",
    lines: [
      {
        name: "Insolvency Check",
        text: "€0.05 per call, up from €0.02. Bundles that include it keep their current price.",
      },
      {
        name: "PII Redaction",
        text: "€0.05 per call, up from €0.03. Bundles that include it keep their current price.",
      },
      {
        name: "Risk Summary Writer",
        text: "€0.10 per call, up from €0.05. Bundles that include it keep their current price.",
      },
      {
        name: "HS Code Lookup",
        text: "€0.05 per call, up from €0.03.",
      },
    ],
  },
];
