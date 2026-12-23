import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import {
  FORMER_FIELDS,
  NAME_FIELDS,
  TRADE_FIELDS,
  compareNames,
  readBankName,
  searchFilter,
  tradeName,
  type BankName,
  type Closeness,
} from "./lib/fdic-names.js";

/**
 * us-bank-check — is this US bank insured by the FDIC now? Looked up live in
 * FDIC BankFind by certificate number, or by name with an optional state.
 *
 * Data rule DEC-20261023-A, preferred lane: an official API, no key. The FDIC
 * labels the institutions dataset public domain (lib/vendor-terms.data.json has
 * the sentence). Only /banks/institutions is called: the API's history and
 * failures datasets carry no licence label of their own, so how a bank ended is
 * read from the change code on the institution's own record.
 *
 * The answers this tool must never give:
 *   - "insured" about a look-alike or a closed bank. A verdict by name needs
 *     exactly one record with that legal name and no other record whose legal,
 *     former or trade name is the same or nearly so. Everything else is a list
 *     of candidates, each with its own status.
 *   - "not insured" because a name was missed. `fdic_insured` is only set when
 *     one record was identified. An empty search is `no_match` and says what it
 *     does not prove, credit unions (insured by the NCUA) included.
 *   - an answer from a search that did not work. BankFind answers 200 with no
 *     rows to a filter it does not understand, so every empty reply is checked
 *     against a bank that must be there, and anything unexpected throws
 *     UpstreamUnavailableError, unbilled.
 *
 * Personal data: none. The records describe institutions, and the field list
 * below is an allow-list.
 */

const ENDPOINT = "https://api.fdic.gov/banks/institutions";
const LABEL = "FDIC BankFind";
const TIMEOUT_MS = 15_000;
/** More records than this for one name is a name too common to compare. */
const MAX_RECORDS = 2_000;
const MAX_CANDIDATES = 25;
/** The FDIC publishes weekly; an older copy cannot say what is insured now. */
const MAX_AGE_DAYS = 45;
/** JPMorgan Chase Bank, N.A.: the record that must be there when the source works. */
const CONTROL_CERT = 628;
const CONTROL_NAME = "JPMorgan Chase Bank";

const FIELDS = [
  "CERT", "ACTIVE", "INACTIVE", "INSDIF", "INSAGNT1", "BKCLASS", "CHRTAGNT", "REGAGNT", "IBA",
  "CITY", "STALP", "ESTYMD", "INSDATE", "ENDEFYMD", "INSDROPDATE", "CHANGEC1", "NEWCERT", "ULTCERT",
  "WEBADDR", "ASSET", "RUNDATE", ...NAME_FIELDS,
].join(",");

export const ATTRIBUTION =
  "Source: Federal Deposit Insurance Corporation (FDIC), BankFind institutions data, public domain. " +
  "The FDIC does not endorse Strale and has not reviewed this result.";

export const COVERAGE_NOTE =
  "Deposit insurance covers deposits up to the legal limit, not investments. A matching name does not prove that a website, " +
  "app or caller belongs to the bank: compare the web address and call the bank on a number you already trust.";

export const CREDIT_UNION_NOTE =
  "Credit unions are not in this data: their deposits are insured by the National Credit Union Administration (NCUA), not by the FDIC.";

type Row = Record<string, unknown>;

const unusable = (detail: string) => new UpstreamUnavailableError(LABEL, detail, { code: "unexpected_reply", retryable: true });

// ─── Input ───────────────────────────────────────────────────────────────────

const STATES = new Set(
  ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR " +
    "PA RI SC SD TN TX UT VT VA WA WV WI WY AS FM GU MH MP PR PW VI").split(" "),
);

export interface BankQuery {
  cert: number | null;
  text: string | null;
  name: BankName | null;
  state: string | null;
}

const present = (v: unknown) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");

export function readQuery(input: CapabilityInput): BankQuery {
  const byCert = present(input.certificate_number);
  const byName = present(input.bank_name);
  if (byCert === byName) {
    throw new Error("Provide 'certificate_number' (e.g. 628) or 'bank_name' (e.g. JPMorgan Chase Bank), one of the two.");
  }
  if (byCert) {
    const raw = String(input.certificate_number).trim().replace(/^(?:fdic\s*)?(?:cert(?:ificate)?\.?\s*)?(?:#|no\.?)?\s*/i, "");
    if (/^\d{9}$/.test(raw)) {
      throw new Error("'certificate_number' must be an FDIC certificate number, such as 628. Nine digits is a bank routing number, which this tool does not look up.");
    }
    if (!/^\d{1,6}$/.test(raw) || Number(raw) === 0) {
      throw new Error("'certificate_number' must be an FDIC certificate number of up to six digits, such as 628.");
    }
    if (present(input.state)) throw new Error("'state' must be left out when 'certificate_number' is given: a certificate number names one bank.");
    return { cert: Number(raw), text: null, name: null, state: null };
  }

  if (typeof input.bank_name !== "string") throw new Error("'bank_name' must be text, such as JPMorgan Chase Bank.");
  const text = input.bank_name.replace(/\s+/g, " ").trim();
  if (text.length > 120) throw new Error("'bank_name' must be at most 120 characters.");
  if (/:\/\/|^www\.|^\S+\.(?:com|net|org|bank|gov|us)$/i.test(text)) {
    throw new Error("'bank_name' must be the bank's name, not a web address.");
  }
  const name = readBankName(text);
  if (name.core.length < 2 || searchFilter(name) === null) {
    throw new Error("'bank_name' must be more than words most banks share: add the one that tells it from others, such as JPMorgan in JPMorgan Chase Bank.");
  }
  let state: string | null = null;
  if (present(input.state)) {
    state = String(input.state).trim().toUpperCase();
    if (!STATES.has(state)) throw new Error("'state' must be a two-letter US state or territory code, such as OH.");
  }
  return { cert: null, text, name, state };
}

// ─── Source ──────────────────────────────────────────────────────────────────

interface Reply {
  total: number;
  rows: Row[];
}

async function institutions(filters: string, limit: number): Promise<Reply> {
  const params = [
    `filters=${encodeURIComponent(filters)}`,
    `fields=${encodeURIComponent(FIELDS)}`,
    `limit=${limit}`,
    "format=json",
  ].join("&");
  let res: Response;
  try {
    // The caller's words only reach the filter as letters and digits.
    // unguarded-fetch-ok: fixed api.fdic.gov host
    res = await fetch(`${ENDPOINT}?${params}`, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw fetchUnavailable(LABEL, err);
  }
  if (!res.ok) throw httpUnavailable(LABEL, res.status);
  let body: Row;
  try {
    body = await readJsonWithLimit<Row>(res);
  } catch (err) {
    throw fetchUnavailable(LABEL, err);
  }
  const total = (body?.meta as Row | undefined)?.total;
  if (!Array.isArray(body?.data) || typeof total !== "number") throw unusable("the reply was not a list of institutions.");
  const rows = body.data.map((d) => (d as Row | null)?.data as Row);
  if (rows.some((r) => typeof r !== "object" || r === null)) throw unusable("the reply was not a list of institutions.");
  if (total <= limit && rows.length !== total) throw unusable(`the reply held ${rows.length} of ${total} institutions.`);
  return { total, rows };
}

/** Records by certificate number. The control record proves that an absent number is really absent. */
async function byCertificate(certs: number[]): Promise<Map<number, Row>> {
  const wanted = [...new Set([...certs, CONTROL_CERT])];
  const { rows } = await institutions(`CERT:(${wanted.join(" OR ")})`, wanted.length);
  const found = new Map(rows.map((r) => [Number(r.CERT), r]));
  if (!found.has(CONTROL_CERT)) throw unusable("a bank that must be in the data did not come back.");
  if ([...found.keys()].some((c) => !wanted.includes(c))) throw unusable("the reply held other institutions than the ones asked for.");
  return found;
}

async function byName(q: BankQuery): Promise<{ rows: Row[]; stateOnly: boolean; asOf: string }> {
  const filter = searchFilter(q.name!)!;
  let reply = await institutions(filter, MAX_RECORDS);
  let stateOnly = false;
  if (reply.total > MAX_RECORDS && q.state) {
    reply = await institutions(`(${filter}) AND STALP:${q.state}`, MAX_RECORDS);
    stateOnly = true;
  }
  if (reply.total > MAX_RECORDS) {
    throw new Error(
      `'bank_name' must be more specific: ${reply.total} FDIC records hold those words. ` +
        `${q.state ? "Add the city or another word of the name" : "Add 'state' or another word of the name"}, or send 'certificate_number'.`,
    );
  }
  if (reply.rows.length === 0) {
    const control = await institutions(searchFilter(readBankName(CONTROL_NAME))!, MAX_RECORDS);
    if (!control.rows.some((r) => Number(r.CERT) === CONTROL_CERT)) {
      throw unusable("a name search for a bank that must be in the data came back empty.");
    }
    return { rows: [], stateOnly, asOf: dataDate(control.rows) };
  }
  return { rows: reply.rows, stateOnly, asOf: dataDate(reply.rows) };
}

// ─── Reading a record ────────────────────────────────────────────────────────

function str(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

/** MM/DD/YYYY to YYYY-MM-DD; 12/31/9999 is the FDIC's "no such date". */
export function isoDate(v: unknown): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(str(v) ?? "");
  return m && m[3] !== "9999" ? `${m[3]}-${m[1]}-${m[2]}` : null;
}

function dataDate(rows: Row[]): string {
  const dates = rows.map((r) => isoDate(r.RUNDATE));
  if (dates.length === 0 || dates.includes(null)) throw unusable("the reply did not say which date its data is from.");
  const oldest = (dates as string[]).sort()[0];
  const age = (Date.now() - Date.parse(`${oldest}T00:00:00Z`)) / 86_400_000;
  if (!(age <= MAX_AGE_DAYS && age >= -2)) throw unusable(`its data is dated ${oldest}, which cannot tell what is insured now.`);
  return oldest;
}

const CHARTER_CLASS: Record<string, string> = {
  N: "National bank",
  NM: "State-chartered commercial bank, not a Federal Reserve member",
  SM: "State-chartered commercial bank, Federal Reserve member",
  SB: "Federally chartered savings bank or savings association (formerly supervised by the OTS)",
  SI: "State-chartered savings bank",
  SL: "State-chartered savings association",
  OI: "Insured US branch of a foreign bank",
  NC: "Noninsured commercial bank or trust company",
  NS: "Noninsured savings institution",
  CU: "Credit union",
};
const AGENCY: Record<string, string> = {
  OCC: "Office of the Comptroller of the Currency",
  FDIC: "Federal Deposit Insurance Corporation",
  FED: "Federal Reserve",
  OTS: "Office of Thrift Supervision",
  STATE: "State authority",
  SOVER: "Foreign government",
};
const named = (table: Record<string, string>, v: unknown) => {
  const code = str(v);
  return code === null ? null : (table[code] ?? code);
};

/** The FDIC's change codes for the end of an institution, with the FDIC's own wording. */
const ENDINGS: Record<number, { how: string; term: string }> = {
  211: { how: "failed", term: "Failure - Whole Institution" },
  215: { how: "failed", term: "Failure - Multiple Acquirer" },
  230: { how: "failed", term: "Closing - Failure Payoff" },
  213: { how: "resolved_with_government_assistance", term: "Merger - Assisted" },
  216: { how: "resolved_with_government_assistance", term: "Bridge Bank Resolution" },
  217: { how: "resolved_with_government_assistance", term: "Passthrough Receivership/Conservatorship Resolution" },
  235: { how: "resolved_with_government_assistance", term: "RTC Supervised Payoffs, Liquidations, and Closings" },
  221: { how: "merged", term: "Absorption - Without Assistance" },
  222: { how: "merged", term: "Consolidated - Without Assistance" },
  223: { how: "merged", term: "Merger - Without Assistance" },
  224: { how: "merged", term: "Affiliated Institution Merger (Corporate Reorganization)" },
  225: { how: "merged", term: "Partial Purchase & Assumption - Without Assistance" },
  240: { how: "closed_voluntarily", term: "Closing - Voluntary" },
};

export type Status = "insured" | "closed" | "insurance_ended" | "not_insured";

export interface Standing {
  status: Status;
  ended: { date: string; how: string; fdic_term: string | null } | null;
}

/** What one record says. Any combination of flags the data did not hold when this was written is refused. */
export function readStanding(r: Row): Standing {
  const active = Number(r.ACTIVE);
  const inactive = Number(r.INACTIVE);
  const open = str(r.ENDEFYMD) === "12/31/9999";
  const end = isoDate(r.ENDEFYMD);
  if (active === 1 && inactive === 0 && open) {
    if (Number(r.INSDIF) === 1 && r.INSAGNT1 === "DIF") return { status: "insured", ended: null };
    if (Number(r.INSDIF) === 0 && r.INSAGNT1 === "NONE") return { status: "not_insured", ended: null };
  }
  if (active === 0 && inactive === 1) {
    if (end) {
      const ending = ENDINGS[Number(r.CHANGEC1)];
      return { status: "closed", ended: { date: end, how: ending?.how ?? "not_stated", fdic_term: ending?.term ?? null } };
    }
    const dropped = isoDate(r.INSDROPDATE);
    if (open && dropped) return { status: "insurance_ended", ended: { date: dropped, how: "insurance_ended", fdic_term: null } };
  }
  throw unusable(`the record for certificate ${str(r.CERT)} has a status this tool does not know.`);
}

function certOf(v: unknown, own: number): number | null {
  const n = Number(str(v) ?? 0);
  return Number.isInteger(n) && n > 0 && n !== own ? n : null;
}

const legalName = (r: Row): string => {
  const name = str(r.NAME);
  if (!name || !Number.isInteger(Number(r.CERT))) throw unusable("a record came without its name or number.");
  return name;
};

function describe(status: Status, name: string, ended: Standing["ended"], asOf: string): string {
  if (status === "insured") return `${name} is open and insured by the FDIC, by data of ${asOf}.`;
  if (status === "not_insured") return `${name} is open but not insured by the FDIC, by data of ${asOf}.`;
  if (status === "insurance_ended") return `The FDIC insurance of ${name} ended on ${ended!.date}. It is not insured by the FDIC now.`;
  const how: Record<string, string> = {
    failed: "it failed",
    resolved_with_government_assistance: "it was wound up or merged with government assistance",
    merged: "it was merged into or taken over by another institution",
    closed_voluntarily: "it closed voluntarily",
    not_stated: "the data does not say how",
  };
  return `${name} closed on ${ended!.date}: ${how[ended!.how]}. It is not an open FDIC-insured bank now.`;
}

async function bankAnswer(r: Row, asOf: string) {
  const cert = Number(r.CERT);
  const name = legalName(r);
  const { status, ended } = readStanding(r);
  const branch = Number(r.IBA) === 1 || r.BKCLASS === "OI";

  let successor = null;
  let latest = null;
  if (ended) {
    const next = certOf(r.NEWCERT, cert);
    const last = certOf(r.ULTCERT, cert);
    if (next || last) {
      const found = await byCertificate([next, last].filter((c): c is number => c !== null));
      const who = (c: number | null) => {
        if (c === null) return null;
        const row = found.get(c);
        return { certificate_number: c, name: row ? legalName(row) : null, fdic_insured: row ? readStanding(row).status === "insured" : null };
      };
      successor = who(next);
      latest = who(last);
    }
  }
  return {
    result: "bank" as const,
    fdic_insured: status === "insured",
    summary: describe(status, branch ? `The US branch of ${name}` : name, ended, asOf),
    bank: {
      certificate_number: cert,
      name,
      status,
      city: str(r.CITY),
      state: str(r.STALP),
      charter_class: named(CHARTER_CLASS, r.BKCLASS),
      charter_class_code: str(r.BKCLASS),
      chartered_by: named(AGENCY, r.CHRTAGNT),
      primary_regulator: named(AGENCY, r.REGAGNT),
      established: isoDate(r.ESTYMD),
      insured_since: isoDate(r.INSDATE),
      website: str(r.WEBADDR),
      foreign_bank_branch: branch,
      trade_names: TRADE_FIELDS.map((f) => str(r[f])).filter((s): s is string => s !== null),
      former_names: FORMER_FIELDS.map((f) => str(r[f])).filter((s): s is string => s !== null),
      ended: ended && { ...ended, successor, latest_successor: latest },
    },
  };
}

// ─── Choosing between records ────────────────────────────────────────────────

type Kind = "legal_name" | "trade_name" | "former_name";
interface Match {
  row: Row;
  kind: Kind;
  heldName: string;
  closeness: Closeness;
}
const CLOSENESS: Closeness[] = ["exact", "close", "contains"];
const KINDS: Kind[] = ["legal_name", "trade_name", "former_name"];
const rank = (m: Match) => CLOSENESS.indexOf(m.closeness) * 3 + KINDS.indexOf(m.kind);

function matchRow(name: BankName, row: Row): Match | null {
  const held: Array<[Kind, string | null]> = [
    ["legal_name", str(row.NAME)],
    ...TRADE_FIELDS.map((f): [Kind, string | null] => ["trade_name", str(row[f])]),
    ...FORMER_FIELDS.map((f): [Kind, string | null] => ["former_name", str(row[f])]),
  ];
  let best: Match | null = null;
  for (const [kind, heldName] of held) {
    if (!heldName) continue;
    const closeness = compareNames(name, readBankName(kind === "trade_name" ? tradeName(heldName) : heldName));
    if (!closeness) continue;
    const m: Match = { row, kind, heldName, closeness };
    if (!best || rank(m) < rank(best)) best = m;
  }
  return best;
}

/** One bank only when it alone has this legal name and no other record comes near it. */
export function onlyMatch(name: BankName, matches: Match[]): Match | null {
  const exact = matches.filter((m) => m.closeness === "exact" && m.kind === "legal_name");
  if (exact.length !== 1) return null;
  // With the legal ending given ("…, N.A."), a bank without it is another bank.
  const near = matches.filter((m) => m !== exact[0] && (m.closeness === "exact" || (m.closeness === "close" && name.ending === "")));
  return near.length === 0 ? exact[0] : null;
}

function candidate(m: Match) {
  const { status, ended } = readStanding(m.row);
  return {
    certificate_number: Number(m.row.CERT),
    name: legalName(m.row),
    city: str(m.row.CITY),
    state: str(m.row.STALP),
    status,
    ended_on: ended?.date ?? null,
    how_it_ended: ended?.how ?? null,
    matched_on: m.kind,
    matched_name: m.heldName,
    match: m.closeness,
  };
}

async function answer(q: BankQuery) {
  if (q.cert !== null) {
    const found = await byCertificate([q.cert]);
    const asOf = dataDate([...found.values()]);
    const row = found.get(q.cert);
    if (row) return { ...(await bankAnswer(row, asOf)), data_as_of: asOf };
    return {
      result: "no_match" as const,
      fdic_insured: null,
      summary: `No match found: FDIC BankFind has no institution with certificate number ${q.cert}. Check the number, or search by 'bank_name'.`,
      bank: null,
      data_as_of: asOf,
    };
  }

  const name = q.name!;
  const { rows, stateOnly, asOf } = await byName(q);
  const all = rows.map((r) => matchRow(name, r)).filter((m): m is Match => m !== null);
  const inState = q.state ? all.filter((m) => m.row.STALP === q.state) : all;
  const otherStates = q.state !== null && inState.length === 0 && all.length > 0;
  const matches = otherStates ? all : inState;

  if (matches.length === 0) {
    return {
      result: "no_match" as const,
      fdic_insured: null,
      summary:
        `No match found for "${q.text}"${stateOnly ? ` among banks with their head office in ${q.state}` : ""} in FDIC BankFind. ` +
        "This does not mean the bank is uninsured: it can be listed under another legal name, and apps and financial technology " +
        "companies are not banks themselves but may keep money at one. Ask for the legal name or FDIC certificate number of the bank.",
      bank: null,
      data_as_of: asOf,
    };
  }
  const only = otherStates ? null : onlyMatch(name, matches);
  if (only) return { ...(await bankAnswer(only.row, asOf)), data_as_of: asOf, others: matches.length - 1 };

  const insured = (m: Match) => Number(readStanding(m.row).status === "insured");
  const listed = [...matches]
    .sort((a, b) => rank(a) - rank(b) || insured(b) - insured(a) || Number(b.row.ASSET ?? 0) - Number(a.row.ASSET ?? 0))
    .slice(0, MAX_CANDIDATES);
  return {
    result: "candidates" as const,
    fdic_insured: null,
    summary:
      `${matches.length === 1 ? "One institution is" : `${matches.length} institutions are`} possible for "${q.text}"` +
      (otherStates ? `, none with its head office in ${q.state}` : q.state ? ` with a head office in ${q.state}` : "") +
      (matches.length > listed.length ? ` (the ${listed.length} closest are listed)` : "") +
      ". This tool does not choose between them: pick the right one and send its 'certificate_number'.",
    bank: null,
    candidates: listed.map(candidate),
    candidates_total: matches.length,
    candidates_truncated: matches.length > listed.length,
    data_as_of: asOf,
  };
}

registerCapability("us-bank-check", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const a = await answer(q);
  const creditUnion = q.text !== null && /credit\s+union|\bf\.?c\.?u\b/i.test(q.text);
  const others = "others" in a ? a.others : 0;
  return {
    output: {
      result: a.result,
      fdic_insured: a.fdic_insured,
      summary: creditUnion ? `${a.summary} ${CREDIT_UNION_NOTE}` : a.summary,
      bank: a.bank,
      candidates: "candidates" in a ? a.candidates : [],
      candidates_total: "candidates" in a ? a.candidates_total : 0,
      candidates_truncated: "candidates" in a ? a.candidates_truncated : false,
      notes: [
        ...(a.result === "no_match" || creditUnion ? [CREDIT_UNION_NOTE] : []),
        ...(others > 0
          ? [`This is the only institution with exactly this name; ${others} more ${others === 1 ? "has" : "have"} a longer or related one. Compare the city and state.`]
          : []),
        ...(a.bank?.foreign_bank_branch
          ? ["This record is the US branch of a foreign bank. It covers that branch only, not the bank abroad or its other offices."]
          : []),
        COVERAGE_NOTE,
      ],
      data_as_of: a.data_as_of,
      attribution: ATTRIBUTION,
    },
    provenance: { source: "FDIC BankFind (api.fdic.gov)", fetched_at: new Date().toISOString() },
  };
});
