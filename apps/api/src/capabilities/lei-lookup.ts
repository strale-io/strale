import { registerCapability, type CapabilityInput } from "./index.js";
import { gleifFetch } from "./lib/gleif.js";
import { resolveCountryAlpha2 } from "./lib/iso-3166.js";
import { foldDiacritics } from "../lib/company-name-match.js";
import {
  companiesNamed,
  nameRules,
  nameWithoutForm,
  readCompanyName,
  theCompanyNamed,
  type FoundCompany,
  type LegalForm,
} from "../lib/exact-company-name.js";

/**
 * LEI (Legal Entity Identifier) lookup via GLEIF API.
 * Free, no auth required. Supports lookup by LEI code or company name.
 *
 * A name search answers only for the one entity with exactly the name asked
 * for, legal form and punctuation aside, an active one before an inactive one.
 */

const LEI_RE = /^[A-Z0-9]{20}$/;

async function lookupByLei(lei: string): Promise<Record<string, unknown>> {
  const response = await gleifFetch(`/lei-records/${lei}`);

  if (response.status === 404) {
    throw new Error(`LEI ${lei} not found in GLEIF database.`);
  }
  if (!response.ok) throw new Error(`GLEIF API returned HTTP ${response.status}`);

  const data = (await response.json()) as any;
  return parseGleifRecord(data.data);
}

/**
 * Legal forms of a legal name in GLEIF, in full and short: those this tool
 * expanded before, those of the register tools (NO, EE, CH, DK, US, UK, LV) and
 * the Finnish and Hungarian ones. GLEIF holds every country, so forms with
 * different abbreviations stay apart: an AG is not an SA, an A/S not an AS.
 * Each spelling is also what GLEIF is searched for.
 */
const FORMS: readonly LegalForm[] = [
  { form: "GmbH", written: ["GmbH", "Gesellschaft mit beschränkter Haftung", "Gesellschaft mit beschraenkter Haftung"] },
  { form: "AG", written: ["AG", "Aktiengesellschaft"] },
  { form: "KG", written: ["KG", "Kommanditgesellschaft", "KmG"] },
  { form: "OHG", written: ["OHG", "Offene Handelsgesellschaft"] },
  { form: "KGaA", written: ["KGaA", "Kommanditgesellschaft auf Aktien", "Kommanditaktiengesellschaft", "KmAG"] },
  { form: "eG", written: ["eG", "eingetragene Genossenschaft", "Genossenschaft", "Gen"] },
  { form: "UG", written: ["UG", "UG (haftungsbeschränkt)", "Unternehmergesellschaft", "Unternehmergesellschaft (haftungsbeschränkt)"] },
  { form: "BV", written: ["BV", "B.V.", "Besloten Vennootschap", "Besloten Vennootschap met beperkte aansprakelijkheid"] },
  { form: "NV", written: ["NV", "N.V.", "Naamloze Vennootschap"] },
  { form: "SA", written: [
    "SA", "Société Anonyme", "Sociedad Anónima", "Società Anonima", "Societad Anonima", "Sociedade Anónima", "samvirkeforetak",
  ] },
  { form: "SAS", written: ["SAS", "Société par Actions Simplifiée"] },
  { form: "SASU", written: ["SASU", "Société par Actions Simplifiée Unipersonnelle"] },
  { form: "SARL", written: ["SARL", "Sàrl", "Société à Responsabilité Limitée"] },
  { form: "Sagl", written: ["Sagl", "Società a garanzia limitata"] },
  { form: "Scrl", written: ["Scrl", "Societad cun responsabladad limitada"] },
  { form: "SpA", written: ["SpA", "S.p.A.", "Società per Azioni"] },
  { form: "Srl", written: ["Srl", "S.r.l.", "Società a responsabilità limitata"] },
  { form: "SL", written: ["SL", "S.L.", "Sociedad Limitada"] },
  { form: "SNC", written: [
    "SNC", "Société en nom collectif", "Società in nome collettivo", "Kollektivgesellschaft", "KlG", "SCL", "Societad collettiva",
  ] },
  { form: "SCS", written: ["SCM", "SAC", "Société en commandite", "Società in accomandita", "Societad commanditara"] },
  { form: "SCA", written: [
    "SCMA", "SACA", "SACM", "Société en commandite par actions", "Società in accomandita per azioni",
    "Societad acziunara en commandita",
  ] },
  { form: "SCoop", written: ["SCoo", "Société coopérative", "Società cooperativa", "Societad cooperativa"] },
  { form: "AB", written: ["AB", "Aktiebolag", "Aktiebolaget", "AB (publ)", "Aktiebolag (publ)"] },
  { form: "AS", written: ["AS", "Aksjeselskap", "Aksjeselskapet", "Aktsiaselts", "Akciju sabiedrība"] },
  { form: "A/S", written: ["A/S", "Aktieselskab"] },
  { form: "ApS", written: ["ApS", "Anpartsselskab"] },
  { form: "ASA", written: ["ASA", "Allmennaksjeselskap"] },
  { form: "ANS", written: ["ANS", "Ansvarlig selskap"] },
  { form: "DA", written: ["DA", "Selskap med delt ansvar", "Ansvarlig selskap med delt ansvar"] },
  { form: "KS", written: ["KS", "Kommandittselskap", "Komandītsabiedrība"] },
  { form: "BA", written: ["BA", "Selskap med begrenset ansvar"] },
  { form: "SE", written: ["SE", "Europeisk selskap"] },
  { form: "SCE", written: ["SCE", "Europeisk samvirkeforetak"] },
  { form: "STI", written: ["STI", "Stiftelse"] },
  { form: "SF", written: ["SF", "Statsforetak"] },
  { form: "IKS", written: ["IKS", "Interkommunalt selskap"] },
  { form: "KF", written: ["KF", "Kommunalt foretak"] },
  { form: "FKF", written: ["FKF", "Fylkeskommunalt foretak"] },
  { form: "RHF", written: ["RHF", "Regionalt helseforetak"] },
  { form: "HF", written: ["HF", "Helseforetak"] },
  { form: "NUF", written: ["NUF"] },
  { form: "OÜ", written: ["OÜ", "Osaühing"] },
  { form: "TÜ", written: ["TÜ", "Täisühing"] },
  { form: "UÜ", written: ["UÜ", "Usaldusühing"] },
  { form: "ühistu", written: ["ühistu", "Tulundusühistu"] },
  { form: "SIA", written: ["SIA", "Sabiedrība ar ierobežotu atbildību"] },
  { form: "IK", written: ["IK", "Individuālais komersants"] },
  { form: "PS", written: ["PS", "Pilnsabiedrība"] },
  { form: "Oy", written: ["Oy", "Osakeyhtiö"] },
  { form: "Oyj", written: ["Oyj", "Abp", "Julkinen osakeyhtiö"] },
  { form: "Kft", written: ["Kft", "Korlátolt felelősségű társaság"] },
  { form: "Inc", written: ["Inc", "Incorporated"] },
  { form: "Corp", written: ["Corp", "Corporation"] },
  { form: "Co", written: ["Co", "Company", "& Co", "& Company"] },
  { form: "Ltd", written: ["Ltd", "Limited", "Cyfyngedig", "Cyf"] },
  { form: "LLC", written: ["LLC", "L.L.C.", "Limited Liability Company"] },
  { form: "LP", written: ["LP", "L.P.", "Limited Partnership", "Partneriaeth Cyfyngedig"] },
  { form: "LLP", written: ["LLP", "L.L.P.", "Limited Liability Partnership", "Partneriaeth Atebolrwydd Cyfyngedig"] },
  { form: "PLC", written: ["PLC", "P.L.C.", "Public Limited Company", "Cwmni Cyfyngedig Cyhoeddus"] },
];

/**
 * Also without accents, except TÜ and UÜ: "tu" and "uu" are words. A name can
 * open with its form: "AS Example", "Aktiebolaget Example".
 */
const LEI_NAMES = nameRules(
  FORMS.map(({ form, written }) => ({ form, written: written.flatMap((w) => (w.length > 2 ? [w, foldDiacritics(w)] : [w])) })),
  /^(?:o[üu]|osa[üu]hing|a\/?s|aktsiaselts|ab|aktiebolaget|sia|akciju sabiedr[īi]ba|sabiedr[īi]ba ar ierobe[žz]otu atbild[īi]bu|t[äa]is[üu]hing|usaldus[üu]hing|(?:tulundus)?[üu]histu)\s/i,
);

const UNITED_KINGDOM = new Set(["england wales", "england and wales"]);

/**
 * The country to search legal addresses in. Registers send their own values
 * ("england-wales", "US-DE"); one that names no country is left out.
 */
function countryAsked(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  const words = text.toLowerCase().replace(/&/g, "and").replace(/[\s_-]+/g, " ");
  if (UNITED_KINGDOM.has(words)) return "GB";
  const ofSubdivision = /^([A-Za-z]{2})-[A-Za-z0-9]{1,3}$/.exec(text)?.[1];
  return resolveCountryAlpha2(ofSubdivision ?? text) ?? resolveCountryAlpha2(words) ?? undefined;
}

/** The most names one search reads. */
const PAGE_SIZE = 100;

async function gleifSearch(name: string, country: string | undefined): Promise<{ records: any[]; all: boolean }> {
  let url = `/lei-records?filter[entity.legalName]=${encodeURIComponent(name)}&page[size]=${PAGE_SIZE}`;
  if (country) {
    url += `&filter[entity.legalAddress.country]=${encodeURIComponent(country)}`;
  }
  const response = await gleifFetch(url);
  if (!response.ok) throw new Error(`GLEIF API search returned HTTP ${response.status}`);
  const data = (await response.json()) as any;
  const records: any[] = data?.data ?? [];
  const total = data?.meta?.pagination?.total ?? records.length;
  return { records, all: records.length < PAGE_SIZE && total <= records.length };
}

/**
 * The one entity with this name. Refuses, uncharged, when none or more than one
 * has it. GLEIF is searched without the legal form, so that every way of writing
 * it is found. When that is more than one page, it is asked again with the form
 * that was sent, in each way it is written.
 */
async function searchByName(name: string, country: string | undefined): Promise<Record<string, unknown>> {
  const text = nameWithoutForm(name, LEI_NAMES);
  let { records, all } = await gleifSearch(text, country);
  const { form } = readCompanyName(name, LEI_NAMES);
  if (!all && form !== null) {
    const written = FORMS.find((f) => f.form === form)!.written;
    const searches = new Map([name, ...written.map((w) => `${text} ${w}`)].map((s) => [foldDiacritics(s.toLowerCase()), s]));
    const pages = await Promise.all([...searches.values()].map((s) => gleifSearch(s, country)));
    records = [...pages.flatMap((p) => p.records), ...records];
    all = pages.every((p) => p.all);
  }

  const entities = new Map(records.map(parseGleifRecord).map((e) => [String(e.lei), e]));
  const companies: FoundCompany[] = [...entities].map(([id, e]) => ({
    id,
    name: String(e.legal_name),
    organisation: e.category !== "SOLE_PROPRIETOR",
    ...(e.status === "INACTIVE" ? { status: "INACTIVE" } : {}),
  }));
  // Of the entities with the name, an active one is meant over an inactive one.
  const same = companiesNamed(name, companies, LEI_NAMES);
  const passedOver = new Set(same.some((c) => !c.status) ? same.filter((c) => c.status).map((c) => c.id) : []);
  const company = theCompanyNamed(
    name,
    {
      companies: companies.filter((c) => !passedOver.has(c.id)),
      incomplete: all ? null : "GLEIF has more names than one page holds",
    },
    LEI_NAMES,
    {
      country: "GLEIF",
      register: country ? `GLEIF, searched only for a legal address in ${country},` : "GLEIF",
      idField: "lei",
      sendId: `Send 'lei' with the 20-character LEI of the intended entity${country ? ", or leave 'jurisdiction' out to search every country" : ""}.`,
    },
  );
  return entities.get(company.id)!;
}

function parseGleifRecord(record: any): Record<string, unknown> {
  const entity = record?.attributes?.entity || {};
  const registration = record?.attributes?.registration || {};

  const legalAddress = entity.legalAddress || {};
  const hqAddress = entity.headquartersAddress || {};

  return {
    lei: record?.attributes?.lei || record?.id || "",
    legal_name: entity.legalName?.name || "",
    jurisdiction: entity.jurisdiction || null,
    category: entity.category || null,
    legal_form: entity.legalForm?.id || null,
    status: entity.status || null,
    registration_status: registration.status || null,
    initial_registration_date: registration.initialRegistrationDate || null,
    last_update_date: registration.lastUpdateDate || null,
    legal_address: {
      line1: legalAddress.addressLines?.[0] || null,
      city: legalAddress.city || null,
      country: legalAddress.country || null,
      postal_code: legalAddress.postalCode || null,
    },
    headquarters_address: {
      line1: hqAddress.addressLines?.[0] || null,
      city: hqAddress.city || null,
      country: hqAddress.country || null,
      postal_code: hqAddress.postalCode || null,
    },
  };
}

registerCapability("lei-lookup", async (input: CapabilityInput) => {
  const textOf = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const lei = textOf(input.lei);
  const companyName = textOf(input.company_name);

  // Also accept from the generic 'task' or fallback chain
  const raw = lei || companyName || textOf(input.task);
  if (!raw) {
    throw new Error("'lei' or 'company_name' is required. Provide a 20-character LEI code or company name.");
  }

  const trimmed = raw.trim().toUpperCase();
  let result: Record<string, unknown>;

  if (LEI_RE.test(trimmed)) {
    result = await lookupByLei(trimmed);
  } else {
    result = await searchByName(raw, countryAsked(input.jurisdiction));
  }

  return {
    output: result,
    provenance: {
      source: "gleif.org",
      fetched_at: new Date().toISOString(),
    },
  };
});
