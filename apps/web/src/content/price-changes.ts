/**
 * Price increases and smaller free allowances, shown on /pricing. Terms section 11 promises
 * that each one is posted there, with its start date, before it starts. Since 1 January 2027 we
 * post it at least NOTICE_DAYS ahead (DEC-20270101-A, number 6), and never raise the price of a
 * call already made. So the row goes live first, in a pull request of its own, and the price
 * changes on its date. test/price-changes.test.ts refuses a new or changed row that starts too
 * soon; rows already on main keep their dates. Nothing checks that a price rise has a row.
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

export const NOTICE_DAYS = 14;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "1 February 2027" as a UTC day. NaN for anything else, so an unreadable date is never on time. */
function startDay(from: string): number {
  const [, day, month, year] = /^(\d{1,2}) ([A-Z][a-z]+) (\d{4})$/.exec(from) ?? [];
  const at = Date.UTC(Number(year), MONTHS.indexOf(month), Number(day));
  const back = new Date(at);
  return MONTHS[back.getUTCMonth()] === month && back.getUTCDate() === Number(day) ? at : NaN;
}

/** The numbers say what a row promises, so new wording is not a new change; a new amount or date is. */
const promise = (from: string, line: { name: string; text: string }) =>
  JSON.stringify([from, line.name, line.text.match(/\d+(?:[.,]\d+)*/g)]);

/** Rows that are not on main yet and start less than NOTICE_DAYS after `today`. */
export function lateChanges(changes: PriceChange[], onMain: PriceChange[], today: Date): string[] {
  const posted = new Set(onMain.flatMap((c) => c.lines.map((line) => promise(c.from, line))));
  const earliest = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + NOTICE_DAYS);
  return changes.flatMap((c) => c.lines
    .filter((line) => !posted.has(promise(c.from, line)) && !(startDay(c.from) >= earliest))
    .map((line) => `${line.name}: from ${c.from}`));
}
