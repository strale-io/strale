/** Three free official API requests (and one login); no Strale executor/dispatcher or DB.
 * Tries lib/eu-trademark.ts against the EUIPO system named by EUIPO_ENVIRONMENT
 * (the sandbox by default) while eu-trademark-search is off sale. Run it where
 * the keys are set: cd apps/api && npx tsx scripts/smoke-euipo-trademark.ts
 * Prints counts, field presence and error codes; never a key, token, reply,
 * owner name or exception.
 */
import { UpstreamUnavailableError } from "../src/lib/upstream-result.js";
import { searchEuTrademarks, type TrademarkRecord } from "../src/capabilities/lib/eu-trademark.js";

// The number and name in EUIPO's published examples; the last tests quoting.
const SEARCHES = [
  { number: "000984401" },
  { query: "Dog", status: "REGISTERED", limit: 10 },
  { query: "White wine", match: "exact", limit: 10 },
];

async function main(): Promise<void> {
  for (const input of SEARCHES) {
    try {
      const { output, provenance } = await searchEuTrademarks(input);
      const records = output.trademarks as TrademarkRecord[];
      const filled = (field: keyof TrademarkRecord) => records.filter((r) => r[field] !== null).length;
      const dates = records.map((r) => r.application_date).filter((d): d is string => d !== null);
      console.log(JSON.stringify({
        input,
        source: provenance.source,
        result: output.result,
        total_results: output.total_results,
        returned: output.returned,
        statuses: [...new Set(records.map((r) => r.status))],
        with_name: filled("name"),
        with_application_date: filled("application_date"),
        newest_first: dates.every((d, i) => i === 0 || dates[i - 1] >= d),
        with_owner: records.filter((r) => r.owners.length > 0).length,
        with_owner_name: records.filter((r) => r.owners.some((o) => o.name !== null)).length,
      }, null, 2));
    } catch (err) {
      // Our own upstream errors are fixed text and a short code; anything else is only named.
      const known = err instanceof UpstreamUnavailableError;
      console.error(JSON.stringify({ input, error_code: known ? err.code : "unexpected", message: known ? err.message : "The check failed outside the EUIPO client." }));
      process.exitCode = 1;
    }
  }
}
await main();
