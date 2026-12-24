/**
 * DataProvider chain for swiss-company-data.
 *
 * Sole provider: Zefix PublicREST API (zefix.admin.ch/ZefixPublicREST)
 *   - Free government API, no rate limits defined
 *   - Requires HTTP Basic Auth: ZEFIX_USERNAME + ZEFIX_PASSWORD
 *   - Attribution required: "Data from Zefix, Federal Office of Justice, Switzerland"
 *
 * The northdata.com Browserless fallback was removed under DEC-20260427-I
 * (commercial KYB-aggregator scraping ban).
 */

import { registerChain } from "../../lib/data-provider.js";
import { inputRefusal } from "../../lib/capability-refusal.js";
import { refuseOtherCountry } from "../../lib/country-sent.js";
import {
  legalFormOf,
  nameRules,
  nameWithoutForm,
  readCompanyName,
  theCompanyNamed,
  type FoundCompany,
} from "../../lib/exact-company-name.js";
import { isSent, shownValue } from "../../lib/name-in-number-field.js";
import { isRecord, openRegisterReads, unreadable } from "../../lib/register-read.js";
import { httpUnavailable } from "../../lib/upstream-result.js";
import { plainCompanyName } from "../lib/company-name-input.js";
import { firstString } from "../lib/input-aliases.js";

const ZEFIX_API = "https://www.zefix.admin.ch/ZefixPublicREST/api/v1";

// Swiss UID: CHE-xxx.xxx.xxx (with or without dashes/dots)
// A longer number is not a UID with something behind it, so it is not cut down to one.
const UID_RE = /(?<![A-Z0-9])CHE[- ]?\d{3}\.?\d{3}\.?\d{3}(?!\d|[.-]\d)/i;
// EHRAID: numeric, typically 5-7 digits
const EHRAID_RE = /^\d{5,7}$/;

function getBasicAuth(): string {
  const username = process.env.ZEFIX_USERNAME;
  const password = process.env.ZEFIX_PASSWORD;
  if (!username || !password) {
    throw new Error(
      "ZEFIX_USERNAME and ZEFIX_PASSWORD are required. Register at https://www.zefix.admin.ch/ZefixPublicREST/",
    );
  }
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

function normalizeUid(raw: string): string {
  // Normalize to CHE123456789 (no dashes/dots)
  return raw.replace(/[- .]/g, "").toUpperCase();
}

// Zefix's `legalForm` is a structured object; the canonical short name
// used in Swiss company correspondence is the German form ("AG", "GmbH",
// "Sàrl", "SA"). Prefer .de, then .en as a fallback so non-Swiss callers
// still get a meaningful string.
export function extractLegalFormShort(legalForm: unknown): string | null {
  if (!legalForm || typeof legalForm !== "object") return null;
  const shortName = (legalForm as { shortName?: Record<string, unknown> }).shortName;
  if (!shortName || typeof shortName !== "object") return null;
  return (shortName.de as string) ?? (shortName.en as string) ?? null;
}

export function extractLegalFormId(legalForm: unknown): number | null {
  if (!legalForm || typeof legalForm !== "object") return null;
  const id = (legalForm as { id?: unknown }).id;
  return typeof id === "number" ? id : null;
}

export function parseCompany(company: Record<string, unknown>): Record<string, unknown> {
  const address = company.address as Record<string, unknown> | undefined;
  // Zefix returns `legalSeat` as a STRING (the municipality name, e.g.
  // "Basel"), NOT as a nested object — the prior parser treated it as an
  // object and silently produced `null` for canton/municipality. The
  // canonical canton code (2 letters, e.g. "BS") lives at the company's
  // top level, not under legalSeat.
  const legalSeatString = typeof company.legalSeat === "string" ? company.legalSeat : null;

  // Build address string
  let addressStr: string | null = null;
  if (address) {
    const parts = [
      address.street,
      address.houseNumber,
      [address.swissZipCode, address.city].filter(Boolean).join(" "),
    ].filter(Boolean);
    addressStr = parts.join(", ") || null;
  }

  return {
    company_name: (company.name as string) ?? null,
    uid: (company.uid as string) ?? null,
    ehraid: (company.ehraid as number) ?? null,
    ch_id: (company.chid as number) ?? (company.chId as number) ?? null,
    legal_form: extractLegalFormShort(company.legalForm),
    legal_form_id: extractLegalFormId(company.legalForm),
    status: (company.status as string) ?? null,
    canton: (company.canton as string) ?? null,
    municipality: legalSeatString,
    address: addressStr,
    purpose: (company.purpose as string) ?? (company.purposeTranslations as any)?.en ?? null,
    registration_date: (company.sogcDate as string) ?? (company.registrationDate as string) ?? null,
    deletion_date: (company.deletionDate as string) ?? null,
    data_source: "Zefix, Federal Office of Justice, Switzerland",
    data_source_url: "https://www.zefix.admin.ch/",
    data_attribution: "Data from Zefix, Federal Office of Justice, Switzerland",
  };
}

/**
 * Legal forms as they end a Swiss company name, in German, French, Italian and
 * Romansh: commercial register ordinance (HRegV), annex 2,
 * https://www.fedlex.admin.ch/eli/cc/2007/686/de. Also without accents.
 */
const SWISS_NAMES = nameRules([
  { form: "AG", written: ["ag", "aktiengesellschaft", "sa", "société anonyme", "societe anonyme", "società anonima", "societa anonima", "societad anonima"] },
  {
    form: "GmbH",
    written: [
      "gmbh", "gesellschaft mit beschränkter haftung", "gesellschaft mit beschraenkter haftung", "gesellschaft mit beschrankter haftung",
      "sàrl", "sarl", "société à responsabilité limitée", "societe a responsabilite limitee",
      "sagl", "società a garanzia limitata", "societa a garanzia limitata", "scrl", "societad cun responsabladad limitada",
    ],
  },
  { form: "Gen", written: ["gen", "genossenschaft", "scoo", "société coopérative", "societe cooperative", "società cooperativa", "societa cooperativa", "societad cooperativa"] },
  { form: "KlG", written: ["klg", "kollektivgesellschaft", "snc", "société en nom collectif", "societe en nom collectif", "società in nome collettivo", "societa in nome collettivo", "scl", "societad collettiva"] },
  { form: "KmG", written: ["kmg", "kommanditgesellschaft", "scm", "société en commandite", "societe en commandite", "sac", "società in accomandita", "societa in accomandita", "societad commanditara"] },
  { form: "KmAG", written: ["kmag", "kommanditaktiengesellschaft", "scma", "société en commandite par actions", "societe en commandite par actions", "saca", "società in accomandita per azioni", "societa in accomandita per azioni", "sacm", "societad acziunara en commandita"] },
]);

const SWITZERLAND = { adjective: "Swiss", own: ["CH", "CHE", "SWITZERLAND", "SCHWEIZ", "SUISSE", "SVIZZERA"], idField: "uid" };

type Company = Record<string, unknown>;
const ZEFIX = "Zefix";

/** The register for one call: each read gives the answer, or what kind of error the register reports. */
function openZefix(auth: string) {
  const read = openRegisterReads(ZEFIX);
  return async (path: string, query?: object): Promise<{ body: unknown } | { error: string }> => {
    const { status, ok, body } = await read(`${ZEFIX_API}${path}`, {
      method: query ? "POST" : "GET",
      headers: { Accept: "application/json", Authorization: auth, ...(query ? { "Content-Type": "application/json" } : {}) },
      ...(query ? { body: JSON.stringify(query) } : {}),
    });
    if (ok) return { body };
    // Its documented errors: {"error": {"type": "RESULTLIST_TO_LARGE", "message": "…"}}
    const error = isRecord(body) && isRecord(body.error) ? body.error.type : null;
    if (status === 404) return { error: "NOT_FOUND" };
    if (typeof error === "string" && error !== "INTERNAL_SERVER_ERROR" && (status === 400 || status === 500)) return { error };
    throw httpUnavailable(ZEFIX, status);
  };
}
type Zefix = ReturnType<typeof openZefix>;

function records(answer: Awaited<ReturnType<Zefix>>): Company[] {
  if ("error" in answer) {
    if (answer.error === "NOT_FOUND") return [];
    throw unreadable(ZEFIX, `it refused the request: ${answer.error}.`);
  }
  const list = Array.isArray(answer.body) ? answer.body : [answer.body];
  if (!list.every(isRecord)) throw unreadable(ZEFIX, "the answer is no list of companies.");
  return list;
}

const idOf = (company: Company) => String(company.uid ?? company.ehraid ?? "");

/** The company with this number. */
async function companyWithNumber(zefix: Zefix, number: { uid: string } | { ehraid: string }): Promise<Company> {
  const [kind, id] = "uid" in number ? ["uid", number.uid] : ["ehraid", number.ehraid];
  const found = records(await zefix(`/company/${kind}/${id}`));
  if (found.length === 0) {
    // An unknown number is answered with an empty list or with 404.
    throw inputRefusal(
      `No Swiss company found for "${id}". The identifier is well-formed but is not in ` +
        "Zefix — it may belong to a deregistered entity, or be a typo. Search by " +
        "company_name instead if you are unsure of the UID.",
      "uid", "Send 'uid' as the UID (CHE-xxx.xxx.xxx) or EHRA ID of a company in Zefix.",
    );
  }
  const company = found.find((c) => (kind === "uid" ? normalizeUid(String(c.uid)) : String(c.ehraid)) === id);
  if (!company) throw unreadable(ZEFIX, "the answer is not the record of the number that was asked for.");
  return company;
}

/** The codes of the legal forms in the register's own list that are the form asked for. */
async function legalFormCodes(zefix: Zefix, form: string): Promise<string[]> {
  const isForm = (names: unknown) =>
    isRecord(names) && ["de", "fr", "it"].some((l) => typeof names[l] === "string" && legalFormOf(names[l], SWISS_NAMES) === form);
  return records(await zefix("/legalForm"))
    .filter((f) => typeof f.uid === "string" && (isForm(f.name) || isForm(f.shortName)))
    .map((f) => f.uid as string);
}

/** 0101 in eCH-0097 is a sole trader (Einzelunternehmen): its name holds a person's name. */
const isOrganisation = ({ legalForm }: Company) => isRecord(legalForm) && typeof legalForm.uid === "string" && legalForm.uid !== "0101";

/**
 * The one company in Zefix with this name. Refuses, uncharged, when none or more
 * than one has it. The search gives every company whose name begins with the
 * text, or an error when there are too many. It is then asked again for the
 * legal form that was sent. Without one it is not answered: a company with
 * another form could have the name.
 */
async function companyNamed(zefix: Zefix, asked: string): Promise<Company> {
  const plain = (text: string) => text.replace(/\*/g, " ").trim();
  const short = plain(nameWithoutForm(asked, SWISS_NAMES));
  const name = short.length >= 3 ? short : plain(asked);
  const refuse = (why: string) => inputRefusal(
    `'company_name' must be a name that Zefix can search for, and ${shownValue(asked)} ${why}`,
    "company_name", "Send 'company_name' as the full registered name, or 'uid' with the UID of the company.",
  );
  if (name.length < 3) throw refuse("is shorter than three characters.");

  const answer = await zefix("/company/search", { name });
  let incomplete: string | null = null;
  let found: Company[] = [];
  if ("error" in answer && answer.error === "RESULTLIST_TO_LARGE") {
    const { form } = readCompanyName(asked, SWISS_NAMES);
    incomplete = "the register has too many names that begin like it to list them";
    if (form !== null) {
      const codes = await legalFormCodes(zefix, form);
      const answers = await Promise.all(codes.map((legalFormUid) => zefix("/company/search", { name, legalFormUid })));
      const listed = answers.filter((a) => !("error" in a && a.error === "RESULTLIST_TO_LARGE"));
      if (codes.length > 0 && listed.length === codes.length) incomplete = null;
      found = listed.flatMap(records);
    }
  } else {
    if ("error" in answer && /^INVALID_/.test(answer.error)) throw refuse("is not accepted by its search.");
    found = records(answer);
  }
  if (!found.every((c) => typeof c.name === "string" && c.name && idOf(c))) throw unreadable(ZEFIX, "a company has no name or no number.");
  if (found.length === 0 && incomplete === null) {
    // Zefix matches diacritics LITERALLY and does no folding of its own:
    // "Nestle" returns 0 results while "Nestlé" returns 15 including Nestlé AG.
    throw inputRefusal(
      `No confident Swiss registry match for ${shownValue(asked)}: Zefix has no company whose name begins like this. Its search matches accented ` +
        `characters literally: send the exact registered spelling (e.g. "Nestlé" rather than "Nestle"), or 'uid'.`,
      "company_name", "Send 'company_name' in the exact registered spelling with its accents, or 'uid' with the UID of the company.",
    );
  }
  const companies: FoundCompany[] = found.map((c) => ({
    id: idOf(c),
    name: c.name as string,
    organisation: isOrganisation(c),
    ...(c.status === "CANCELLED" ? { status: "cancelled" } : c.status === "BEING_CANCELLED" ? { status: "being cancelled" } : {}),
  }));
  const company = theCompanyNamed(asked, { companies, incomplete }, SWISS_NAMES, {
    country: "Swiss", register: "Zefix", idField: "uid", sendId: "Send 'uid' with the UID or EHRA ID of the intended company.",
  });
  return found.find((c) => idOf(c) === company.id)!;
}

/** The number in a text, or null when it is a name. */
function numberIn(text: string): { uid: string } | { ehraid: string } | null {
  const uid = text.match(UID_RE);
  if (uid) return { uid: normalizeUid(uid[0]) };
  return EHRAID_RE.test(text) ? { ehraid: text } : null;
}

registerChain({
  capabilitySlug: "swiss-company-data",
  providers: [
    {
      id: "zefix-public-rest",
      name: "Zefix PublicREST API (Federal Office of Justice)",
      type: "api",
      requiredEnvVars: ["ZEFIX_USERNAME", "ZEFIX_PASSWORD"],
      requiredServices: [],
      expectedLatencyMs: 800,
      fetch: async (input) => {
        refuseOtherCountry(input, SWITZERLAND);
        const auth = getBasicAuth();
        const raw = isSent(input.uid)
          ? typeof input.uid === "string" || typeof input.uid === "number" ? String(input.uid).trim() : ""
          : firstString(input, "company_name", "name", "task").trim();
        if (!raw && !isSent(input.uid)) {
          throw new Error(
            "'uid' or 'company_name' is required. Provide a Swiss UID (CHE-xxx.xxx.xxx), EHRAID, or company name.",
          );
        }
        const number = numberIn(raw);
        if (!number && isSent(input.uid)) {
          // Also when a name was sent beside it.
          throw inputRefusal(
            `'uid' must be a Swiss UID (CHE-xxx.xxx.xxx) or EHRA ID, and it was sent as ${shownValue(input.uid)}. ` +
              "Send the number, or leave 'uid' out and send 'company_name'.",
            "uid", "Send 'uid' as the UID (CHE-xxx.xxx.xxx) or EHRA ID, or leave it out and send 'company_name' as the registered company name.",
          );
        }

        const zefix = openZefix(auth);
        const company = number ? await companyWithNumber(zefix, number) : await companyNamed(zefix, plainCompanyName(raw));
        return {
          output: {
            ...parseCompany(company),
            // Only a company with exactly the name asked for is answered for.
            ...(number ? {} : { match_confidence: "exact", matched_registry_name: company.name }),
          },
          provenance: {
            source: "zefix.admin.ch",
            fetched_at: new Date().toISOString(),
            data_attribution: "Data from Zefix, Federal Office of Justice, Switzerland",
          },
        };
      },
    },
  ],
});
