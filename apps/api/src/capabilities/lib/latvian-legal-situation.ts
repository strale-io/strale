import { logWarn } from "../../lib/log.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";

/**
 * Whether a Latvian company that is still registered is insolvent, being wound
 * up or barred from operating, from three open datasets of the Latvian
 * Enterprise Register (data.gov.lv, CC0 1.0, updated daily, no key).
 *
 * Why this exists: the company dataset only says whether a company has been
 * removed. A company in insolvency, liquidation or suspension stays registered,
 * so latvian-company-data answered "Reģistrēts" for it with no warning.
 *
 * The three datasets are not complete either: on 2026-12-23 they listed nothing
 * for 136 registered companies whose officers include an administrator or a
 * liquidator, a failed bank among them. `silenceNotConfirmed` covers those.
 */
const DATASTORE_API = "https://data.gov.lv/dati/api/3/action/datastore_search";
const ROW_LIMIT = 100;
/** One limit for all requests, so slow datasets cannot hold up the company answer. */
const TIMEOUT_MS = 10_000;

/** Most serious first. A definite status outranks "unknown". */
const STATUSES = ["bankrupt", "liquidation", "restructuring", "suspended", "unknown"] as const;
type Status = (typeof STATUSES)[number];

/** Date the three lists below were last compared with the datasets. */
export const LATVIAN_LEGAL_SITUATIONS_AS_OF = "2026-12-23";

/**
 * Every type in the three datasets on that date (18,101, 9,623 and 10,659 rows).
 * Any other type reads "unknown". The liquidation and suspension datasets are
 * published as current entries only and have no end date: an ended one is gone.
 */
export const LATVIAN_LEGAL_SITUATIONS = {
  insolvency: {
    INSOLVENCY: "bankrupt",
    LEGAL_PROTECTION: "restructuring",
    OUT_OF_COURT_LEGAL_PROTECTION: "restructuring",
  },
  liquidation: {
    LIQUIDATION: "liquidation",
    // Activity ended by the register or a court; winding-up follows.
    ACTIVITY_TERMINATED: "liquidation",
    ACTIVITY_TERMINATED_BY_COURT: "liquidation",
    NON_REREGISTRATION: "liquidation",
    REFORM_OF_POLITICAL_PARTIES: "liquidation",
    REFORM_OF_ASSOCIATIONS: "liquidation",
  },
  suspension: {
    // Nearly all are decisions of the State Revenue Service. The portal says that the
    // dataset can also hold resumptions; none was there, so one would read "unknown".
    ECONOMIC_ACTIVITY_SUSPENDED: "suspended",
    ACTIVITY_SUSPENDED: "suspended",
    PROHIBITION_ON_PUBLIC_ACTIVITY: "suspended",
  },
} as const satisfies Record<string, Record<string, Status>>;

/**
 * Ends of an insolvency (`proceeding_resolution_type`) after which nothing is
 * left to run, in the dataset's own words: "pabeigta bankrota procedūra", ended
 * because the report found no assets and nobody would fund it, and "izpildīts
 * kreditoru prasījumu segšanas plāns". The other ends (application rejected,
 * debts settled, settlement, recovery, change to legal protection) leave a
 * company that goes on. On 2026-12-23 two registered companies had ended this
 * way without officers; the ones with a management board had resumed.
 */
const FINAL_OUTCOMES = new Map([
  ["M06", "bankruptcy procedure completed"],
  ["M08", "ended for lack of assets"],
  ["M09", "plan for paying the creditors carried out"],
]);

export type LatvianRegister = keyof typeof LATVIAN_LEGAL_SITUATIONS;
type Row = Record<string, unknown>;

interface Source {
  /** Name of the dataset on data.gov.lv. */
  dataset: string;
  /** About half of the rows on 2026-12-23: with fewer, the dataset is only partly loaded. */
  minimumRows: number;
  resourceId: string;
  idField: string;
  typeField: string;
  sinceField: string;
  /** Only the insolvency dataset keeps ended entries. */
  endField?: string;
  outcomeField?: string;
}

// Only the fields named here are requested. The datasets also hold debtors'
// names and addresses and the text of the decision.
const SOURCES: Record<LatvianRegister, Source> = {
  insolvency: {
    dataset: "maksatnespejas-procesi",
    minimumRows: 9_000,
    resourceId: "8065ad80-1a4d-4afb-b1d1-d93b9a62b1cc",
    idField: "debtor_registration_number",
    typeField: "proceeding_form",
    sinceField: "proceeding_started_on",
    endField: "proceeding_ended_on",
    outcomeField: "proceeding_resolution_type",
  },
  liquidation: {
    dataset: "liquidations",
    minimumRows: 4_800,
    resourceId: "59e7ec49-f1c6-4410-8ee6-e7737ac5eaee",
    idField: "legal_entity_registration_number",
    typeField: "liquidation_type",
    sinceField: "date_from",
  },
  suspension: {
    dataset: "suspensions-prohibitions",
    minimumRows: 5_300,
    resourceId: "1a077ff6-4c4e-4cfe-b603-b7e40851e8a9",
    idField: "legal_entity_registration_number",
    typeField: "suspension_code",
    sinceField: "date_from",
  },
};
export const LATVIAN_REGISTERS = Object.keys(SOURCES) as LatvianRegister[];

export interface LatvianEntry {
  register: LatvianRegister;
  type: string | null;
  since: string | null;
}

export interface LatvianLegalSituation {
  /** null: all three registers answered and none lists a current entry. */
  status: Status | null;
  /** Why the status is "unknown"; null otherwise. */
  reason: string | null;
  /** The entry that decides the status. */
  deciding: LatvianEntry | null;
  /** Every current entry, the deciding one first. */
  entries: LatvianEntry[];
  /** Registers that gave no usable answer, so nothing says the company is not listed there. */
  unavailable: LatvianRegister[];
  /** How an ended insolvency left nothing to run, with its date; null when none did. */
  finalOutcome: string | null;
}

export const latvianDatasetUrl = (register: LatvianRegister): string =>
  `https://data.gov.lv/dati/lv/dataset/${SOURCES[register].dataset}`;

function lookupUrl(register: LatvianRegister, regcode: string): string {
  const { resourceId, idField, typeField, sinceField, endField, outcomeField } = SOURCES[register];
  const query = new URLSearchParams({
    resource_id: resourceId,
    filters: JSON.stringify({ [idField]: Number(regcode) }),
    fields: [idField, typeField, sinceField, endField, outcomeField].filter(Boolean).join(","),
    limit: String(ROW_LIMIT),
  });
  return `${DATASTORE_API}?${query}`;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

interface Page {
  records: Row[];
  total: number;
}

async function readPage(url: string, deadline: AbortSignal): Promise<Page> {
  const res = await fetch(url, { headers: { Accept: "application/json" }, signal: deadline });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await readJsonWithLimit<{ success?: boolean; result?: Partial<Page> }>(res);
  const { records, total } = (data.success && data.result) || {};
  if (!Array.isArray(records)) throw new Error("no records in the answer");
  if (typeof total !== "number" || total < records.length) throw new Error("no usable total in the answer");
  return { records, total };
}

/**
 * Throws when the whole dataset holds fewer rows than it should: one that failed
 * to load, or loaded in part, answers "no entries" for a company that has some.
 */
export async function assertDatasetLoaded(resourceId: string, minimumRows: number, deadline: AbortSignal): Promise<void> {
  const { total } = await readPage(`${DATASTORE_API}?${new URLSearchParams({ resource_id: resourceId, limit: "0" })}`, deadline);
  if (total < minimumRows) throw new Error(`the dataset holds ${total} rows, fewer than ${minimumRows}`);
}

export interface LatvianOfficer {
  position: string | null;
  body: string | null;
}

const LIQUIDATOR_POSITIONS = ["LIQUIDATOR", "REPRESENTATIVE_OF_THE_LIQUIDATOR"];
/** Joint-stock companies, the form of a bank. Of 770 registered ones on 2026-12-23, only 6 had neither a board nor an entry in the datasets. */
const FORMS_WITH_BOARD = ["AS", "SE"];

/**
 * Why a registered company that the insolvency dataset does not list may still
 * be insolvent or wound up, going by its officers; null when nothing says so.
 * `officers` is null when they could not be read: the sign is then not ruled out.
 */
export function silenceNotConfirmed(
  officers: LatvianOfficer[] | null,
  companyType: string | null,
  { entries, finalOutcome }: Pick<LatvianLegalSituation, "entries" | "finalOutcome">,
): string | null {
  const lists = (register: LatvianRegister) => entries.some((e) => e.register === register);
  if (lists("insolvency")) return null;
  if (!officers) {
    return "The Latvian officers register was not reached on this call, so an administrator or liquidator is not ruled out. Try again later.";
  }
  if (officers.some((o) => o.position === "ADMINISTRATOR")) {
    return "The Latvian register names an administrator for this company but lists no open insolvency proceeding, so insolvency is not ruled out.";
  }
  if (lists("liquidation")) return null;
  if (officers.some((o) => LIQUIDATOR_POSITIONS.includes(o.position ?? "") || o.body === "LIQUIDATION_COMMITTEE")) {
    return "The Latvian register names a liquidator for this company but lists no current liquidation, so a winding-up is not ruled out.";
  }
  if (officers.some((o) => o.body === "EXECUTIVE_BOARD")) return null;
  if (finalOutcome) {
    return `The Latvian register lists an insolvency of this company that ended (${finalOutcome}) and no management board, so a winding-up is not ruled out.`;
  }
  if (FORMS_WITH_BOARD.includes(companyType ?? "")) {
    return "The Latvian register lists no management board for this joint-stock company, so insolvency or a winding-up is not ruled out.";
  }
  return null;
}

type ReadEntry = LatvianEntry & { status: Status };
interface Answer {
  register: LatvianRegister;
  /** null when the dataset gave no usable answer. */
  entries: ReadEntry[] | null;
  /** The register lists more entries for the company than were read. */
  truncated: boolean;
  finalOutcome: string | null;
}

async function readRegister(register: LatvianRegister, regcode: string, signal: AbortSignal): Promise<Answer> {
  const source = SOURCES[register];
  try {
    const [{ records, total }] = await Promise.all([
      readPage(lookupUrl(register, regcode), signal),
      assertDatasetLoaded(source.resourceId, source.minimumRows, signal),
    ]);
    if (total > 0 && records.length === 0) throw new Error("the answer names entries but holds none");
    if (records.some((row) => String(row[source.idField]) !== String(Number(regcode)))) {
      throw new Error("the answer holds another company's entries");
    }
    const known = new Map<string, Status>(Object.entries(LATVIAN_LEGAL_SITUATIONS[register]));
    const entries = records
      .filter((row) => !source.endField || !text(row[source.endField]))
      .map((row): ReadEntry => {
        const type = text(row[source.typeField]);
        // An outcome without an end date does not say whether the proceeding still runs.
        const settled = !source.outcomeField || !text(row[source.outcomeField]);
        const status = (settled && known.get(type ?? "")) || "unknown";
        return { register, type, since: text(row[source.sinceField])?.slice(0, 10) ?? null, status };
      });
    const final = records
      .filter((row) => source.endField && text(row[source.endField]) && row[source.typeField] === "INSOLVENCY")
      .flatMap((row) => {
        const code = text(row[source.outcomeField as string]) ?? "";
        const words = FINAL_OUTCOMES.get(code);
        return words ? `${text(row[source.endField as string])?.slice(0, 10)}, ${code}: ${words}` : [];
      });
    return { register, entries, truncated: total > records.length, finalOutcome: final.sort().at(-1) ?? null };
  } catch (err) {
    logWarn("lv-legal-situation-fetch", `${source.dataset} datastore query failed: ${(err as Error).message}`, { regcode });
    return { register, entries: null, truncated: false, finalOutcome: null };
  }
}

const NOT_CHECKED: Record<LatvianRegister, string> = {
  insolvency: "open insolvency proceedings were",
  liquidation: "a current liquidation was",
  suspension: "a current suspension or ban on activity was",
};

const NOT_SETTLED: Record<LatvianRegister, string> = {
  insolvency: "lists a proceeding without an end date that does not settle whether the company is still in insolvency",
  liquidation: "lists an entry that does not settle whether the company is being wound up",
  suspension: "lists an entry that does not settle whether the company may operate",
};

function whyUnknown(answers: Answer[]): string {
  return answers
    .flatMap(({ register, entries, truncated }) => {
      if (!entries) return `The Latvian ${register} register was not reached on this call, so ${NOT_CHECKED[register]} not checked. Try again later.`;
      if (entries.some((e) => e.status === "unknown")) return `The Latvian ${register} register ${NOT_SETTLED[register]}.`;
      return truncated ? `The Latvian ${register} register lists more entries for this company than were read.` : [];
    })
    .join(" ");
}

/** Reads the three registers side by side. Never throws: a register that failed is named in `unavailable`. */
export async function fetchLatvianLegalSituation(regcode: string): Promise<LatvianLegalSituation> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const answers = await Promise.all(LATVIAN_REGISTERS.map((register) => readRegister(register, regcode, signal)));
  const found = answers
    .flatMap((a) => a.entries ?? [])
    .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (b.since ?? "").localeCompare(a.since ?? ""));
  // An entry without a type, or a list that was cut short, answers nothing by itself.
  const unavailable = answers
    .filter(({ entries, truncated }) => {
      if (!entries) return true;
      const named = entries.some((e) => e.type);
      return !named && (truncated || entries.length > 0);
    })
    .map((a) => a.register);
  const settled = answers.every((a) => a.entries && !a.truncated);
  const status = found[0]?.status ?? (settled ? null : "unknown");
  const entries = found.filter((e) => e.type).map(({ register, type, since }): LatvianEntry => ({ register, type, since }));
  const finalOutcome = answers.find((a) => a.finalOutcome)?.finalOutcome ?? null;
  return { status, reason: status === "unknown" ? whyUnknown(answers) : null, deciding: entries[0] ?? null, entries, unavailable, finalOutcome };
}
