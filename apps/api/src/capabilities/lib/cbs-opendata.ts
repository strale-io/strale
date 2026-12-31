/**
 * Reading a Statistics Netherlands (CBS) OData table.
 *
 * CBS returns a series oldest first, so a request cut with $top holds the
 * oldest periods, and sorting it afterwards cannot bring the newest back.
 * Every row is read here, or the call fails.
 */
import { inputRefusal } from "../../lib/capability-refusal.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";
import { UpstreamUnavailableError } from "../../lib/upstream-result.js";

const HOST = "opendata.cbs.nl";
const MAX_PAGES = 10;

export type CbsRow = Record<string, unknown>;

/** A region code such as GM0363. Anything else would be read as a prefix or as OData syntax. */
export function cbsRegionFilter(code: string): string {
  if (!/^(GM\d{4}|(?!GM)[A-Z]{2}\d{2})$/.test(code)) {
    throw inputRefusal(
      "'gm_code' must be a CBS region code such as GM0363 (Amsterdam).",
      "gm_code",
      "Send 'gm_code' as two letters followed by the region's digits, or send 'city'.",
    );
  }
  return `startswith(RegioS,'${code}')`;
}

/** All rows of a table that match the filter, newest period first. `timeoutMs` covers all pages. */
export async function readCbsRows(table: string, options: { filter?: string; timeoutMs: number }): Promise<CbsRow[]> {
  const deadline = AbortSignal.timeout(options.timeoutMs);
  const query = options.filter ? `$filter=${encodeURIComponent(options.filter)}&` : "";
  let url = `https://${HOST}/ODataApi/OData/${table}/TypedDataSet?${query}$format=json`;
  const rows: CbsRow[] = [];

  for (let page = 0; page < MAX_PAGES; page++) {
    const res = await fetch(url, { signal: deadline });
    if (!res.ok) {
      throw new UpstreamUnavailableError("CBS OpenData", `table ${table} answered HTTP ${res.status}.`, { code: `HTTP ${res.status}` });
    }
    const data = await readJsonWithLimit<Record<string, unknown>>(res);
    if (!Array.isArray(data.value)) {
      throw new UpstreamUnavailableError("CBS OpenData", `table ${table} answered without rows.`);
    }
    rows.push(...(data.value as CbsRow[]));

    const next = data["odata.nextLink"];
    if (!next) {
      return rows.sort((a, b) => String(b.Perioden ?? "").localeCompare(String(a.Perioden ?? "")));
    }
    const nextUrl = new URL(String(next), url);
    if (nextUrl.hostname !== HOST) {
      throw new UpstreamUnavailableError("CBS OpenData", `table ${table} pointed to a next page on another host.`, { retryable: false });
    }
    nextUrl.protocol = "https:";
    url = nextUrl.toString();
  }
  throw new UpstreamUnavailableError("CBS OpenData", `table ${table} is longer than ${MAX_PAGES} pages, so its newest rows could not be read.`, { retryable: false });
}

/**
 * The rows of one member of a further dimension, normally its total. A table
 * split by, say, ownership holds a row per member for every year, so rows taken
 * without this compare different groups with each other. Codes come padded.
 */
export function cbsMember(rows: CbsRow[], dimension: string, code: string): CbsRow[] {
  return rows.filter((r) => String(r[dimension] ?? "").trim() === code);
}
