import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";

/**
 * us-carrier-check — does a US motor carrier exist, is it active, and may it
 * haul for hire, from FMCSA's open data on data.transportation.gov.
 *
 * Authority: DEC-20261221-B (Petter, 2026-12-21: build at €0.05 after the free
 * test passed). Data rule DEC-20261023-A, preferred lane: official open
 * government data (the datasets' DCAT metadata says "Rights: public"; U.S.
 * federal government work, 17 U.S.C. §105), read
 * per call through the keyless Socrata (SODA 2) API, with attribution.
 *
 * Four datasets, chosen in the 2026-12-21 free test:
 *   - az4n-8mr2  Company Census File (MCMIS): exists, census status, names,
 *                classification, fleet, safety rating, city/state.
 *   - inys-ebih  Motus Carrier – All With History: operating authority, the
 *                freshest source (refreshed daily, 9:30 US Eastern target).
 *   - b7hi-urve  Motus Complete Carrier – All With History: full authority
 *                history; used only when inys-ebih has no row for the USDOT
 *                number, because it lags a day or two.
 *   - p2mt-9ige  Out of Service Orders: an order is in force while its
 *                rescind_date is empty.
 * The legacy licensing datasets (6eyk-hxee and the rest) were frozen on
 * 2026-05-14 and are deliberately not read.
 *
 * Personal data: the census carries officer names, e-mail addresses and phone
 * numbers. They are never requested ($select is an allow-list) and never
 * mapped into the output. A sole trader's legal name is returned as the
 * register publishes it (DEC-20261023-A: registry-published personal data
 * returned as published).
 *
 * Failure rule (lib/upstream-result.ts): an unknown USDOT number is an answer
 * (exists: false). A source that does not answer is never read as "no
 * record": every required leg must answer, or the call throws
 * UpstreamUnavailableError and is not billed. A 429 is the keyless shared
 * pool throttling us, a transient upstream condition.
 */

const SLUG = "us-carrier-check";
const HOST = "https://data.transportation.gov/resource";

export const DATASETS = {
  census: "az4n-8mr2",
  authority: "inys-ebih",
  authorityHistory: "b7hi-urve",
  outOfService: "p2mt-9ige",
} as const;

const LABELS: Record<string, string> = {
  [DATASETS.census]: "FMCSA Company Census File (data.transportation.gov)",
  [DATASETS.authority]: "FMCSA Motus operating-authority dataset (data.transportation.gov)",
  [DATASETS.authorityHistory]: "FMCSA Motus full-history authority dataset (data.transportation.gov)",
  [DATASETS.outOfService]: "FMCSA out-of-service orders (data.transportation.gov)",
};

export const ATTRIBUTION =
  "Source: U.S. Department of Transportation, Federal Motor Carrier Safety Administration (FMCSA) — " +
  "Company Census File, Motus Carrier operating-authority and Out-of-Service Orders datasets, via " +
  "data.transportation.gov. Provided by FMCSA as a public service; not an official FMCSA determination. " +
  "Strale is not affiliated with or endorsed by FMCSA.";

const SOURCE = "FMCSA open data via data.transportation.gov (Company Census File, Motus Carrier, Out of Service Orders)";

const VERDICT_TIMEOUT_MS = 8_000;
const DOCKET_TIMEOUT_MS = 5_000;
const NAME_TIMEOUT_MS = 10_000;

/**
 * Census fields read. An allow-list, so officer names, e-mail addresses,
 * phone, fax and cell-phone numbers and street addresses never leave
 * data.transportation.gov for us.
 */
export const CENSUS_FIELDS = [
  "dot_number",
  "legal_name",
  "dba_name",
  "status_code",
  "classdef",
  "carrier_operation",
  "business_org_desc",
  "power_units",
  "truck_units",
  "bus_units",
  "total_drivers",
  "hm_ind",
  "safety_rating",
  "safety_rating_date",
  "phy_city",
  "phy_state",
  "phy_country",
  "add_date",
  "mcs150_date",
  "docket1prefix",
  "docket1",
  "docket1_status_code",
  "docket2prefix",
  "docket2",
  "docket2_status_code",
  "docket3prefix",
  "docket3",
  "docket3_status_code",
] as const;

const AUTHORITY_FIELDS = [
  "docket_number",
  "usdot_number",
  "op_auth_type",
  "op_auth_status",
  "min_cov_amount",
  "cargo_req",
  "bond_req",
  "bipd_file",
  "cargo_file",
  "bond_file",
  "legal_name",
  "dba_name",
  "bus_city",
  "bus_state_code",
  "bus_ctry_code",
] as const;

const OOS_FIELDS = ["dot_number", "oos_date", "oos_reason", "rescind_date"] as const;

const NAME_FIELDS = ["dot_number", "legal_name", "dba_name", "phy_city", "phy_state", "phy_country", "status_code"] as const;

type Row = Record<string, unknown>;

interface SodaResult {
  rows: Row[];
  /** The dataset's own last-modified time (Socrata's Last-Modified header), ISO. */
  lastModified: string | null;
}

// ─── Socrata access ──────────────────────────────────────────────────────────

/** Encode SoQL parameters with %20 for spaces (URLSearchParams would write +). */
function encodeParams(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
}

function httpDateToIso(value: string | null): string | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

async function soda(dataset: string, params: Record<string, string>, timeoutMs: number): Promise<SodaResult> {
  const label = LABELS[dataset] ?? `FMCSA dataset ${dataset} (data.transportation.gov)`;
  const url = `${HOST}/${dataset}.json?${encodeParams(params)}`;
  let res: Response;
  try {
    // Fixed host and dataset ids; the caller's values only reach SoQL
    // literals, which are validated and quoted below.
    // unguarded-fetch-ok: fixed data.transportation.gov host
    res = await fetch(url, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw fetchUnavailable(label, err);
  }
  if (res.status === 429) {
    throw new UpstreamUnavailableError(label, "HTTP 429: the keyless shared request pool is throttling; retry shortly.", {
      code: "HTTP 429",
      retryable: true,
    });
  }
  if (!res.ok) throw httpUnavailable(label, res.status);

  let body: unknown;
  try {
    body = await readJsonWithLimit<unknown>(res);
  } catch (err) {
    throw fetchUnavailable(label, err);
  }
  if (!Array.isArray(body)) {
    throw new UpstreamUnavailableError(label, "the reply was not a list of records.", { code: "unparseable", retryable: false });
  }
  return {
    rows: body.filter((r): r is Row => typeof r === "object" && r !== null && !Array.isArray(r)),
    lastModified: httpDateToIso(res.headers.get("last-modified")),
  };
}

/** A SoQL string literal. Callers pass only validated values; quotes are doubled regardless. */
function lit(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

// ─── Input ───────────────────────────────────────────────────────────────────

export type CarrierQuery =
  | { kind: "usdot"; usdot: string }
  | { kind: "docket"; prefix: "MC" | "MX" | "FF"; number: string }
  | { kind: "name"; name: string; state: string | null; limit: number };

function present(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
}

/** "USDOT 239039", "DOT#239039", 239039, "00239039" → "239039". */
export function normalizeUsdot(raw: unknown): string {
  // A leading minus with no DOT/US prefix is a negative number, not a separator.
  if ((typeof raw === "number" && raw < 0) || (typeof raw === "string" && raw.trim().startsWith("-"))) {
    throw new Error("'usdot_number' must be a USDOT number of up to 8 digits, such as 239039.");
  }
  const text = typeof raw === "number" && Number.isFinite(raw) ? String(Math.trunc(raw)) : typeof raw === "string" ? raw : "";
  const cleaned = text.trim().toUpperCase().replace(/^(?:US\s*)?(?:DOT)?\s*(?:NO\.?|NUMBER)?\s*[#:\-]?\s*/, "").replace(/[\s,]/g, "");
  if (!/^\d{1,9}$/.test(cleaned)) {
    throw new Error("'usdot_number' must be a USDOT number of up to 8 digits, such as 239039.");
  }
  const digits = cleaned.replace(/^0+/, "");
  if (digits === "" || digits.length > 8) {
    throw new Error("'usdot_number' must be a USDOT number of up to 8 digits, such as 239039.");
  }
  return digits;
}

/** "MC-121805", "mc 121805", "MC00121805" → { MC, 121805 }; bare digits from mc_number → MC. */
export function normalizeDocket(raw: unknown, bareDigitsPrefix: "MC" | null): { prefix: "MC" | "MX" | "FF"; number: string } {
  const text = typeof raw === "number" && Number.isFinite(raw) ? String(Math.trunc(raw)) : typeof raw === "string" ? raw : "";
  const cleaned = text.trim().toUpperCase().replace(/[\s\-#.:]/g, "");
  const m = cleaned.match(/^(MC|MX|FF)?(\d{1,10})$/);
  const prefix = (m?.[1] ?? bareDigitsPrefix) as "MC" | "MX" | "FF" | null;
  const number = m ? m[2].replace(/^0+/, "") : "";
  if (!m || !prefix || number === "" || number.length > 8) {
    throw new Error("'docket_number' must be an MC, MX or FF docket number, such as MC121805.");
  }
  return { prefix, number };
}

/** Upper-cased, wildcard-free name for a SoQL LIKE. */
export function normalizeName(raw: unknown): string {
  const text = typeof raw === "string" ? raw : "";
  const cleaned = text
    .toUpperCase()
    .replace(/[%_\\]/g, " ")
    .replace(/[^A-Z0-9&'.,\- ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length < 3) {
    throw new Error("'company_name' must be at least 3 letters or digits of the carrier's legal or DBA name.");
  }
  if (cleaned.length > 100) {
    throw new Error("'company_name' must be at most 100 characters.");
  }
  return cleaned;
}

export function readQuery(input: CapabilityInput): CarrierQuery {
  const usdotRaw = [input.usdot_number, input.dot_number, input.usdot].find(present);
  if (usdotRaw !== undefined) return { kind: "usdot", usdot: normalizeUsdot(usdotRaw) };

  if (present(input.docket_number)) return { kind: "docket", ...normalizeDocket(input.docket_number, "MC") };
  if (present(input.mc_number)) return { kind: "docket", ...normalizeDocket(input.mc_number, "MC") };

  const nameRaw = [input.company_name, input.name, input.legal_name].find(present);
  if (nameRaw !== undefined) {
    let state: string | null = null;
    if (present(input.state)) {
      const s = String(input.state).trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(s)) throw new Error("'state' must be a two-letter state or province code, such as TX.");
      state = s;
    }
    const limit = readBoundedInt(input.limit, "limit", { min: 1, max: 25, fallback: 10 });
    return { kind: "name", name: normalizeName(nameRaw), state, limit };
  }

  throw new Error("Provide 'usdot_number' (e.g. 239039), 'docket_number' (e.g. MC121805) or 'company_name'.");
}

// ─── Mapping ─────────────────────────────────────────────────────────────────

function str(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function int(v: unknown): number | null {
  const s = str(v);
  if (s === null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function amount(v: unknown): number | null {
  const s = str(v);
  if (s === null) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Motus flags arrive as Y/N in one dataset and true/false in the other. */
function flag(v: unknown): boolean | null {
  const s = str(v)?.toUpperCase();
  if (s === "Y" || s === "TRUE") return true;
  if (s === "N" || s === "FALSE") return false;
  return null;
}

/** YYYYMMDD, YYYY-MM-DD or a Socrata floating timestamp → YYYY-MM-DD. */
export function isoDate(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}`;
  const dashed = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (dashed) return `${dashed[1]}-${dashed[2]}-${dashed[3]}`;
  return null;
}

const CENSUS_STATUS: Record<string, string> = { A: "active", I: "inactive", P: "pending" };
const OPERATION: Record<string, string> = { A: "interstate", B: "intrastate_hazmat", C: "intrastate_non_hazmat" };
const SAFETY_RATING: Record<string, string> = { S: "satisfactory", C: "conditional", U: "unsatisfactory" };

export type AuthorityClass = "carrier" | "private_carrier" | "broker" | "freight_forwarder" | "other";

/**
 * Only a for-hire motor-carrier authority lets its holder haul for hire;
 * brokers and forwarders arrange transport, and a private-carrier authority
 * (e.g. "Mexico Domiciled Private Motor Carrier of Property") covers only the
 * holder's own goods. "private" is checked before "motor carrier".
 */
export function authorityClass(type: string | null): AuthorityClass {
  const t = (type ?? "").toLowerCase();
  if (t.includes("broker")) return "broker";
  if (t.includes("freight forwarder")) return "freight_forwarder";
  if (t.includes("private")) return "private_carrier";
  if (t.includes("motor carrier") || t.includes("emergency temporary authority")) return "carrier";
  return "other";
}

export function mapCensus(row: Row) {
  const dockets: { docket_number: string; status_code: string | null }[] = [];
  for (const i of [1, 2, 3]) {
    const prefix = str(row[`docket${i}prefix`]);
    const number = str(row[`docket${i}`]);
    if (prefix && number) dockets.push({ docket_number: `${prefix}${number.replace(/^0+/, "")}`, status_code: str(row[`docket${i}_status_code`]) });
  }
  const statusCode = str(row.status_code);
  const classdef = str(row.classdef);
  const op = str(row.carrier_operation);
  const hm = str(row.hm_ind)?.toUpperCase();
  const rating = str(row.safety_rating)?.toUpperCase();
  return {
    usdot_number: str(row.dot_number),
    legal_name: str(row.legal_name),
    dba_name: str(row.dba_name),
    census_status: statusCode ? CENSUS_STATUS[statusCode] ?? null : null,
    census_status_code: statusCode,
    classification: classdef ? classdef.split(";").map((c) => c.trim()).filter(Boolean) : [],
    operation: op ? OPERATION[op] ?? null : null,
    business_type: str(row.business_org_desc),
    hazmat_carrier: hm === "Y" ? true : hm === "N" ? false : null,
    power_units: int(row.power_units),
    truck_units: int(row.truck_units),
    bus_units: int(row.bus_units),
    total_drivers: int(row.total_drivers),
    safety_rating: rating ? SAFETY_RATING[rating] ?? null : null,
    safety_rating_date: isoDate(row.safety_rating_date),
    physical_city: str(row.phy_city),
    physical_state: str(row.phy_state),
    physical_country: str(row.phy_country),
    registered_on: isoDate(row.add_date),
    mcs150_updated_on: isoDate(row.mcs150_date),
    census_dockets: dockets,
  };
}

export function mapAuthority(row: Row) {
  const type = str(row.op_auth_type);
  return {
    docket_number: str(row.docket_number),
    authority_type: type,
    authority_class: authorityClass(type),
    status: str(row.op_auth_status),
    bipd_insurance_required_amount: amount(row.min_cov_amount),
    bipd_insurance_on_file_amount: amount(row.bipd_file),
    cargo_insurance_required: flag(row.cargo_req),
    cargo_insurance_on_file: flag(row.cargo_file),
    bond_required: flag(row.bond_req),
    bond_on_file: flag(row.bond_file),
  };
}

type Authority = ReturnType<typeof mapAuthority>;
type Census = ReturnType<typeof mapCensus>;

export function mapOrder(row: Row) {
  const rescind = isoDate(row.rescind_date);
  return {
    oos_date: isoDate(row.oos_date),
    reason: str(row.oos_reason),
    rescind_date: rescind,
    in_force: rescind === null,
  };
}

type Order = ReturnType<typeof mapOrder>;

function dedupeAuthorities(list: Authority[]): Authority[] {
  const seen = new Set<string>();
  const out: Authority[] = [];
  for (const a of list) {
    const key = `${a.docket_number}|${a.authority_type}|${a.status}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  const rank = (a: Authority) => (a.status === "Active" ? 0 : a.status === "Pending" ? 1 : 2);
  return out.sort((a, b) => rank(a) - rank(b) || (a.authority_type ?? "").localeCompare(b.authority_type ?? ""));
}

// ─── Verdict ─────────────────────────────────────────────────────────────────

export interface Verdict {
  exists: boolean;
  active: boolean | null;
  may_haul: boolean | null;
  for_hire_authority: "active" | "broker_or_forwarder_only" | "none_active" | "none_on_file";
  reasons: string[];
}

function describeAuthority(a: Authority): string {
  return `${a.authority_type ?? "unnamed authority"}${a.docket_number ? ` (${a.docket_number})` : ""}`;
}

function isForHireInterstate(census: Census | null): boolean {
  if (!census) return false;
  const forHire = census.classification.some((c) => /^AUTHORIZED FOR HIRE$/i.test(c));
  return forHire && census.operation === "interstate";
}

export function decide(
  usdot: string,
  census: Census | null,
  authorities: Authority[],
  orders: Order[],
  authorityFromHistory: boolean,
): Verdict {
  const reasons: string[] = [];
  const exists = census !== null || authorities.length > 0 || orders.length > 0;

  if (!exists) {
    reasons.push(`No carrier with USDOT number ${usdot} is in FMCSA's Company Census File or its operating-authority datasets.`);
    return { exists: false, active: false, may_haul: false, for_hire_authority: "none_on_file", reasons };
  }

  const name = census?.legal_name ?? null;
  if (census) {
    reasons.push(`USDOT ${usdot} is in FMCSA's Company Census File${name ? ` as ${name}` : ""}.`);
    if (census.census_status === "active") {
      reasons.push("The census lists it as active, which means registered and in business; on its own that does not mean it may operate.");
    } else if (census.census_status === "inactive") {
      reasons.push("The census lists it as inactive, which means no longer in business.");
    } else if (census.census_status === "pending") {
      reasons.push("The census lists it as pending: a Mexico-domiciled carrier applying for operating authority.");
    } else {
      reasons.push("The census record carries no recognised status.");
    }
  } else {
    reasons.push(
      `USDOT ${usdot} has FMCSA operating-authority or out-of-service records but no Company Census File record yet; the census can lag a day or two behind new registrations.`,
    );
  }

  const inForce = orders.filter((o) => o.in_force);
  if (inForce.length > 0) {
    const o = inForce[0];
    reasons.push(
      `An out-of-service order${o.oos_date ? ` dated ${o.oos_date}` : ""} is in force${o.reason ? ` (reason: ${o.reason})` : ""}, so it may not operate.`,
    );
  } else {
    const rescinded = orders.length;
    reasons.push(
      rescinded > 0
        ? `No out-of-service order is in force (${rescinded} earlier order${rescinded === 1 ? " was" : "s were"} rescinded).`
        : "No out-of-service order is on record.",
    );
  }
  const oos = inForce.length > 0;

  const active = census === null ? null : census.census_status === "active" && !oos;

  const activeCarrier = authorities.filter((a) => a.status === "Active" && a.authority_class === "carrier");
  const activeOther = authorities.filter(
    (a) => a.status === "Active" && (a.authority_class === "broker" || a.authority_class === "freight_forwarder"),
  );
  const activePrivate = authorities.filter((a) => a.status === "Active" && a.authority_class === "private_carrier");

  let forHire: Verdict["for_hire_authority"];
  if (activeCarrier.length > 0) forHire = "active";
  else if (activeOther.length > 0) forHire = "broker_or_forwarder_only";
  else if (authorities.length > 0) forHire = "none_active";
  else forHire = "none_on_file";

  if (activeCarrier.length > 0) {
    reasons.push(`Active operating authority: ${[...activeCarrier, ...activeOther, ...activePrivate].map(describeAuthority).join("; ")}.`);
  } else if (activePrivate.length > 0) {
    reasons.push(
      `Its active authority is ${[...activePrivate, ...activeOther].map(describeAuthority).join("; ")}; a private-carrier authority covers hauling its own goods only, not hauling for hire.`,
    );
  } else if (activeOther.length > 0) {
    reasons.push(
      `Its only active authority is ${activeOther.map(describeAuthority).join("; ")}, which allows arranging transport, not hauling.`,
    );
  } else if (authorities.length > 0) {
    const statuses = [...new Set(authorities.map((a) => a.status ?? "unknown"))].join(", ");
    reasons.push(`None of its operating authority is active (status: ${statuses}).`);
  }
  if (authorityFromHistory && authorities.length > 0) {
    reasons.push(
      "Authority status comes from FMCSA's full-history authority dataset, because the current one has no record for this number; that dataset can lag a day or two.",
    );
  }

  let mayHaul: boolean | null;
  if (oos) {
    mayHaul = false;
    if (activeCarrier.length > 0) {
      reasons.push(
        "The out-of-service order and the authority data disagree: the order is in force while FMCSA's authority data still shows active authority, which can lag. Confirm with FMCSA before relying on either.",
      );
    }
  } else if (activeCarrier.length > 0) {
    mayHaul = true;
    if (census && census.census_status !== "active") {
      reasons.push("The census status and the authority status disagree; the census can lag a day or two.");
    }
  } else if (activePrivate.length > 0) {
    // A private carrier may haul its own goods; whether it may haul for hire
    // is "no authority", which this data reports as for_hire_authority.
    mayHaul = null;
  } else if (authorities.length > 0) {
    mayHaul = false;
  } else if (!census) {
    mayHaul = null;
    reasons.push("With no census record and no operating authority on file, this data cannot say whether it may haul.");
  } else if (census.census_status !== "active") {
    mayHaul = false;
  } else if (isForHireInterstate(census)) {
    mayHaul = false;
    reasons.push(
      "It is registered as an interstate for-hire carrier, but no operating-authority record was found, so this data gives it no authority to haul for hire across state lines.",
    );
  } else {
    mayHaul = null;
    reasons.push(
      "It holds no interstate for-hire operating authority. Private carriers hauling their own goods, exempt for-hire carriers and intrastate-only carriers need none from FMCSA, so this data does not say whether it may operate; state intrastate permits are not covered.",
    );
  }

  return { exists, active, may_haul: mayHaul, for_hire_authority: forHire, reasons };
}

// ─── Lookups ─────────────────────────────────────────────────────────────────

function unavailableError(reason: unknown): Error {
  return reason instanceof Error ? reason : new Error(String(reason));
}

async function verdictFor(usdot: string, query: Record<string, unknown>) {
  const authWhere = { $where: `usdot_number=${lit(usdot)}`, $select: AUTHORITY_FIELDS.join(","), $limit: "100" };
  const [census, auth, history, oos] = await Promise.allSettled([
    soda(DATASETS.census, { $where: `dot_number=${usdot}`, $select: CENSUS_FIELDS.join(","), $limit: "5" }, VERDICT_TIMEOUT_MS),
    soda(DATASETS.authority, authWhere, VERDICT_TIMEOUT_MS),
    soda(DATASETS.authorityHistory, authWhere, VERDICT_TIMEOUT_MS),
    soda(
      DATASETS.outOfService,
      { $where: `dot_number=${lit(usdot)}`, $select: OOS_FIELDS.join(","), $order: "oos_date DESC", $limit: "50" },
      VERDICT_TIMEOUT_MS,
    ),
  ]);
  // Every leg the verdict reads must have answered. Reading a failed leg as
  // "no record" would sell a fabricated negative.
  if (census.status === "rejected") throw unavailableError(census.reason);
  if (auth.status === "rejected") throw unavailableError(auth.reason);
  if (oos.status === "rejected") throw unavailableError(oos.reason);

  let authority = auth.value;
  let authorityDataset: string = DATASETS.authority;
  let fromHistory = false;
  if (authority.rows.length === 0) {
    // Only now is the lagging full-history dataset needed.
    if (history.status === "rejected") throw unavailableError(history.reason);
    authority = history.value;
    authorityDataset = DATASETS.authorityHistory;
    fromHistory = true;
  }

  const censusRow = census.value.rows.find((r) => str(r.dot_number)?.replace(/^0+/, "") === usdot) ?? census.value.rows[0] ?? null;
  const carrier = censusRow ? mapCensus(censusRow) : null;
  const authorities = dedupeAuthorities(authority.rows.map(mapAuthority));
  const orders = oos.value.rows.map(mapOrder).sort((a, b) => (b.oos_date ?? "").localeCompare(a.oos_date ?? ""));
  const verdict = decide(usdot, carrier, authorities, orders, fromHistory);

  // A carrier with authority but no census row yet: name it from the authority record.
  let carrierOut: Record<string, unknown> | null = carrier;
  if (!carrier && authority.rows.length > 0) {
    const first = authority.rows[0];
    carrierOut = {
      usdot_number: usdot,
      legal_name: str(first.legal_name),
      dba_name: str(first.dba_name),
      census_status: null,
      census_status_code: null,
      physical_city: str(first.bus_city),
      physical_state: str(first.bus_state_code),
      physical_country: str(first.bus_ctry_code),
    };
  }

  const inForce = orders.filter((o) => o.in_force);
  return {
    output: {
      query: { ...query, usdot_number: usdot },
      result_type: "verdict",
      exists: verdict.exists,
      active: verdict.active,
      may_haul: verdict.may_haul,
      for_hire_authority: verdict.for_hire_authority,
      reasons: verdict.reasons,
      carrier: carrierOut,
      operating_authorities: authorities,
      out_of_service: {
        in_force: inForce.length > 0,
        in_force_orders: inForce,
        orders,
      },
      candidates: [],
      data_as_of: {
        census: census.value.lastModified,
        operating_authority: authority.lastModified,
        operating_authority_dataset: authorityDataset,
        out_of_service: oos.value.lastModified,
      },
      attribution: ATTRIBUTION,
    },
    provenance: {
      source: SOURCE,
      fetched_at: new Date().toISOString(),
      datasets: [DATASETS.census, authorityDataset, DATASETS.outOfService],
      attribution: ATTRIBUTION,
    },
  };
}

function emptyResult(query: Record<string, unknown>, resultType: "verdict" | "candidates", reasons: string[], asOf: Record<string, unknown>, candidates: unknown[] = []) {
  const isVerdict = resultType === "verdict";
  return {
    output: {
      query,
      result_type: resultType,
      exists: isVerdict ? false : null,
      active: isVerdict ? false : null,
      may_haul: isVerdict ? false : null,
      for_hire_authority: isVerdict ? "none_on_file" : null,
      reasons,
      carrier: null,
      operating_authorities: [],
      out_of_service: null,
      candidates,
      data_as_of: asOf,
      attribution: ATTRIBUTION,
    },
    provenance: { source: SOURCE, fetched_at: new Date().toISOString(), attribution: ATTRIBUTION },
  };
}

async function byDocket(prefix: string, number: string) {
  const docket = `${prefix}${number}`;
  const query = { input_type: "docket_number", value: docket };
  const motusWhere = {
    $where: `docket_number=${lit(docket)}`,
    $select: "usdot_number,legal_name,dba_name,bus_state_code,op_auth_status",
    $limit: "20",
  };
  const censusWhere = [1, 2, 3].map((i) => `(docket${i}prefix=${lit(prefix)} AND docket${i}=${lit(number)})`).join(" OR ");
  const legs = await Promise.allSettled([
    soda(DATASETS.authority, motusWhere, DOCKET_TIMEOUT_MS),
    soda(DATASETS.authorityHistory, motusWhere, DOCKET_TIMEOUT_MS),
    soda(DATASETS.census, { $where: censusWhere, $select: NAME_FIELDS.join(","), $limit: "20" }, DOCKET_TIMEOUT_MS),
  ]);

  const motusRows = legs.slice(0, 2).flatMap((l) => (l.status === "fulfilled" ? l.value.rows : []));
  const censusRows = legs[2].status === "fulfilled" ? legs[2].value.rows : [];
  // Motus assigns one docket per authority and is the current register of
  // dockets; the census keeps the legacy numbers. Prefer Motus when it knows.
  const fromMotus = [...new Set(motusRows.map((r) => str(r.usdot_number)?.replace(/^0+/, "")).filter((v): v is string => !!v))];
  const fromCensus = [...new Set(censusRows.map((r) => str(r.dot_number)?.replace(/^0+/, "")).filter((v): v is string => !!v))];
  // The census keeps legacy docket mappings only; when Motus knows nothing
  // and one of its legs failed, the census alone is not an answer.
  if (fromMotus.length === 0) {
    const motusFailed = legs.slice(0, 2).find((l): l is PromiseRejectedResult => l.status === "rejected");
    if (motusFailed) throw unavailableError(motusFailed.reason);
  }
  const usdots = fromMotus.length > 0 ? fromMotus : fromCensus;

  if (usdots.length === 0) {
    // "No such docket" is only an answer when every source answered.
    const failed = legs.find((l): l is PromiseRejectedResult => l.status === "rejected");
    if (failed) throw unavailableError(failed.reason);
    return emptyResult(query, "verdict", [`No carrier with docket number ${docket} is in FMCSA's Motus authority datasets or the Company Census File.`], {
      census: legs[2].status === "fulfilled" ? legs[2].value.lastModified : null,
      operating_authority: legs[0].status === "fulfilled" ? legs[0].value.lastModified : null,
      operating_authority_dataset: DATASETS.authority,
      out_of_service: null,
    });
  }

  if (usdots.length === 1) return verdictFor(usdots[0], query);

  // One docket, several USDOT numbers: list them rather than pick one.
  const candidates = usdots.slice(0, 25).map((dot) => {
    const c = censusRows.find((r) => str(r.dot_number)?.replace(/^0+/, "") === dot);
    const m = motusRows.find((r) => str(r.usdot_number)?.replace(/^0+/, "") === dot);
    const status = str(c?.status_code);
    return {
      usdot_number: dot,
      legal_name: str(c?.legal_name) ?? str(m?.legal_name),
      dba_name: str(c?.dba_name) ?? str(m?.dba_name),
      city: str(c?.phy_city),
      state: str(c?.phy_state) ?? str(m?.bus_state_code),
      country: str(c?.phy_country),
      census_status: status ? CENSUS_STATUS[status] ?? null : null,
    };
  });
  return emptyResult(
    query,
    "candidates",
    [`Docket number ${docket} is linked to ${usdots.length} USDOT numbers; check one of the candidates by its usdot_number for a verdict.`],
    {
      census: legs[2].status === "fulfilled" ? legs[2].value.lastModified : null,
      operating_authority: legs[0].status === "fulfilled" ? legs[0].value.lastModified : null,
      operating_authority_dataset: DATASETS.authority,
      out_of_service: null,
    },
    candidates,
  );
}

async function byName(name: string, state: string | null, limit: number) {
  const query: Record<string, unknown> = { input_type: "company_name", value: name, state };
  const like = lit(`%${name}%`);
  let where = `(upper(legal_name) like ${like} OR upper(dba_name) like ${like})`;
  if (state) where += ` AND phy_state=${lit(state)}`;
  const result = await soda(
    DATASETS.census,
    { $where: where, $select: NAME_FIELDS.join(","), $order: "status_code ASC, dot_number ASC", $limit: String(limit) },
    NAME_TIMEOUT_MS,
  );
  const candidates = result.rows.map((r) => {
    const status = str(r.status_code);
    return {
      usdot_number: str(r.dot_number),
      legal_name: str(r.legal_name),
      dba_name: str(r.dba_name),
      city: str(r.phy_city),
      state: str(r.phy_state),
      country: str(r.phy_country),
      census_status: status ? CENSUS_STATUS[status] ?? null : null,
    };
  });
  const reasons =
    candidates.length === 0
      ? [`No carrier in FMCSA's Company Census File has a legal or DBA name containing "${name}"${state ? ` in ${state}` : ""}.`]
      : [
          `${candidates.length} carrier${candidates.length === 1 ? "" : "s"} in FMCSA's Company Census File ${candidates.length === 1 ? "has" : "have"} a legal or DBA name containing "${name}"${state ? ` in ${state}` : ""} (active ones first). A name search is not a verdict: check one by its usdot_number.`,
        ];
  return emptyResult(
    query,
    "candidates",
    reasons,
    { census: result.lastModified, operating_authority: null, operating_authority_dataset: null, out_of_service: null },
    candidates,
  );
}

registerCapability(SLUG, async (input: CapabilityInput) => {
  const q = readQuery(input);
  if (q.kind === "usdot") return verdictFor(q.usdot, { input_type: "usdot_number", value: q.usdot });
  if (q.kind === "docket") return byDocket(q.prefix, q.number);
  return byName(q.name, q.state, q.limit);
});
