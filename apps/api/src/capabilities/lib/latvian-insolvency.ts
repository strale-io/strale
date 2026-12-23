import { logWarn } from "../../lib/log.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";

/**
 * Open insolvency and legal-protection proceedings of a Latvian company, from
 * the open dataset "maksatnespejas-procesi" of the Latvian Enterprise Register
 * (data.gov.lv, CC0 1.0, updated daily, no key).
 *
 * Why this exists: the company dataset only says whether a company has been
 * removed. A company in insolvency proceedings stays registered, so
 * latvian-company-data answered "Reģistrēts" for it with no warning.
 */
const DATASTORE_API = "https://data.gov.lv/dati/api/3/action/datastore_search";
const RESOURCE_ID = "8065ad80-1a4d-4afb-b1d1-d93b9a62b1cc";
const ROW_LIMIT = 100;
/** Own limit, so a slow insolvency dataset cannot hold up the company answer. */
const TIMEOUT_MS = 10_000;

/** Date the proceeding forms below were last compared with the dataset. */
export const LATVIAN_PROCEEDING_FORMS_AS_OF = "2026-12-23";

/** The three forms in the dataset (18,101 rows read). Any other form reads "unknown". */
export const LATVIAN_PROCEEDING_FORMS: ReadonlyMap<string, "bankrupt" | "restructuring"> = new Map([
  ["INSOLVENCY", "bankrupt" as const],
  ["LEGAL_PROTECTION", "restructuring" as const],
  ["OUT_OF_COURT_LEGAL_PROTECTION", "restructuring" as const],
]);

// Only what the status needs: the dataset also holds the debtor's name and address.
const FIELDS = [
  "debtor_registration_number",
  "proceeding_started_on",
  "proceeding_ended_on",
  "proceeding_form",
  "proceeding_resolution_type",
] as const;

type Row = Partial<Record<(typeof FIELDS)[number], string | number | null>>;

export interface LatvianInsolvency {
  /** null: no open proceeding in the dataset. */
  status: "bankrupt" | "restructuring" | "unknown" | null;
  reason: string | null;
  form: string | null;
  since: string | null;
}

export const INSOLVENCY_REGISTER_NOT_REACHED =
  "The Latvian insolvency register was not reached on this call, so open insolvency proceedings were not checked. Try again later.";

/** Asks only how many rows the whole dataset holds. */
const DATASET_SIZE_URL = `${DATASTORE_API}?${new URLSearchParams({ resource_id: RESOURCE_ID, limit: "0" })}`;

export function latvianInsolvencyUrl(regcode: string): string {
  const query = new URLSearchParams({
    resource_id: RESOURCE_ID,
    filters: JSON.stringify({ debtor_registration_number: Number(regcode) }),
    fields: FIELDS.join(","),
    limit: String(ROW_LIMIT),
  });
  return `${DATASTORE_API}?${query}`;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

export function classifyLatvianProceedings(rows: Row[], total: number): LatvianInsolvency {
  const open = rows
    .filter((row) => !text(row.proceeding_ended_on))
    .map((row) => {
      const form = text(row.proceeding_form);
      // An outcome without an end date does not say whether the proceeding still runs.
      const known = text(row.proceeding_resolution_type) ? undefined : LATVIAN_PROCEEDING_FORMS.get(form ?? "");
      return { form, since: text(row.proceeding_started_on)?.slice(0, 10) ?? null, status: known ?? ("unknown" as const) };
    });
  const deciding = (["bankrupt", "restructuring", "unknown"] as const).flatMap((s) => open.filter((p) => p.status === s))[0];
  if (deciding) {
    const reason =
      deciding.status === "unknown"
        ? "The Latvian insolvency register lists a proceeding without an end date that does not settle whether the company is still in insolvency."
        : null;
    return { ...deciding, reason };
  }
  if (total > rows.length) {
    return { status: "unknown", reason: "The Latvian insolvency register lists more proceedings for this company than were read.", form: null, since: null };
  }
  return { status: null, reason: null, form: null, since: null };
}

interface Page {
  records: Row[];
  total: number;
}

async function readPage(url: string, signal: AbortSignal): Promise<Page> {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await readJsonWithLimit<{ success?: boolean; result?: Partial<Page> }>(res);
  const { records, total } = (data.success && data.result) || {};
  if (!Array.isArray(records)) throw new Error("no records in the answer");
  if (typeof total !== "number" || total < records.length) throw new Error("no usable total in the answer");
  return { records, total };
}

/** null when the dataset did not give a usable answer; the caller must then not claim a clean result. */
export async function fetchLatvianInsolvency(regcode: string): Promise<LatvianInsolvency | null> {
  try {
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    // A dataset that failed to load answers "no proceedings" for every company,
    // so its size is asked for next to the lookup.
    const [{ records, total }, dataset] = await Promise.all([readPage(latvianInsolvencyUrl(regcode), signal), readPage(DATASET_SIZE_URL, signal)]);
    if (dataset.total === 0) throw new Error("the dataset is empty");
    if (total > 0 && records.length === 0) throw new Error("the answer names proceedings but holds none");
    if (records.some((row) => String(row.debtor_registration_number) !== String(Number(regcode)))) {
      throw new Error("the answer holds another company's proceedings");
    }
    return classifyLatvianProceedings(records, total);
  } catch (err) {
    logWarn("lv-insolvency-fetch", `insolvency datastore query failed: ${(err as Error).message}`, { regcode });
    return null;
  }
}
