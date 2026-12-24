import { BANK_LIST_CREDIT, bankNameByBic, isListCountry } from "../lib/bank-lists.js";
import { BANK_NOT_LISTED_PREFIX, CapabilityRefusalError } from "../lib/capability-refusal.js";
import { GLEIF_BIC_LEI_CREDIT, NOT_FROM_A_LIST } from "../lib/gleif-bic-lei.js";
import { ALL_ISO_IDENTIFIERS } from "./lib/iso-3166.js";
import { registerCapability, type CapabilityInput } from "./index.js";

// BIC to bank name. Keys are the first 8 characters of a BIC, or bank + country
// (6 characters) where every entry the GLEIF file holds for that pair belongs
// to one legal entity. Never the bank's four letters alone: the same letters
// belong to different banks in different countries (SHBK is Shinhan Bank).
//
// Every row was checked on the date below against the GLEIF BIC-to-LEI file of
// 27 November 2026 and the LEI record it points to. PBNKDEFF and BFSWDE33 are
// not in that file; postbank.de and sozialbank.de state them. Other Austrian and
// Belgian banks come from their central banks' lists, in lib/bank-lists.ts.
export const KNOWN_BICS_AS_OF = "2026-12-24";

export const KNOWN_BICS: Readonly<Record<string, string>> = {
  // Bank + country: one legal entity in the GLEIF file
  ABNANL: "ABN AMRO", BBVAES: "BBVA", BKAUAT: "UniCredit Bank Austria",
  BOFAUS: "Bank of America", BOFIIE: "Bank of Ireland", BREXPL: "mBank",
  BSCHES: "Santander", BUNQNL: "bunq", CAIXES: "CaixaBank",
  CHASUS: "JPMorgan Chase", CITIUS: "Citibank", COBADE: "Commerzbank",
  DABADK: "Danske Bank", DNBANO: "DNB", ESSESE: "SEB",
  HBUKGB: "HSBC UK", HELSFI: "Aktia Bank", INGBNL: "ING",
  INGDDE: "ING", JYBADK: "Jyske Bank", KREDBE: "KBC Bank",
  LOYDGB: "Lloyds Bank", NDEAFI: "Nordea", NDEANO: "Nordea",
  NDEASE: "Nordea", NTSBDE: "N26", NWBKGB: "NatWest",
  OKOYFI: "OP Corporate Bank", POFICH: "PostFinance",
  POLUPL: "Bank Polskiej Spółdzielczości", RABONL: "Rabobank",
  REVOLT: "Revolut", SHBKKR: "Shinhan Bank", SPKRDE: "Sparkasse Krefeld",
  SWEDSE: "Swedbank", TRWIBE: "Wise", UBSWCH: "UBS",
  UNCRIT: "UniCredit", ZKBKCH: "Zürcher Kantonalbank",
  // First 8 characters: the pair is shared by several legal entities
  AIBKIE2D: "AIB", BARCGB22: "Barclays", BCITITMM: "Intesa Sanpaolo",
  BNPAFRPP: "BNP Paribas", DEUTDEFF: "Deutsche Bank", GIBAATWW: "Erste Bank",
  HANDSESS: "Handelsbanken", HSBCHKHH: "HSBC", MIDLGB22: "HSBC Bank",
  NDEADKKK: "Nordea", RBOSGB2L: "Royal Bank of Scotland",
  // From the bank's own website
  BFSWDE33: "SozialBank", PBNKDEFF: "Postbank",
};

const NOT_FROM_GLEIF = new Set(["BFSWDE33", "PBNKDEFF"]);

const ISO_COUNTRIES: Record<string, string> = {
  AF:"Afghanistan",AL:"Albania",DZ:"Algeria",AD:"Andorra",AO:"Angola",
  AR:"Argentina",AM:"Armenia",AU:"Australia",AT:"Austria",AZ:"Azerbaijan",
  BS:"Bahamas",BH:"Bahrain",BD:"Bangladesh",BB:"Barbados",BY:"Belarus",
  BE:"Belgium",BZ:"Belize",BJ:"Benin",BT:"Bhutan",BO:"Bolivia",
  BA:"Bosnia and Herzegovina",BW:"Botswana",BR:"Brazil",BN:"Brunei",BG:"Bulgaria",
  KH:"Cambodia",CM:"Cameroon",CA:"Canada",CL:"Chile",CN:"China",
  CO:"Colombia",CR:"Costa Rica",HR:"Croatia",CU:"Cuba",CY:"Cyprus",
  CZ:"Czech Republic",DK:"Denmark",DO:"Dominican Republic",EC:"Ecuador",EG:"Egypt",
  EE:"Estonia",ET:"Ethiopia",FI:"Finland",FR:"France",DE:"Germany",
  GH:"Ghana",GR:"Greece",GT:"Guatemala",HK:"Hong Kong",HU:"Hungary",
  IS:"Iceland",IN:"India",ID:"Indonesia",IR:"Iran",IQ:"Iraq",
  IE:"Ireland",IL:"Israel",IT:"Italy",JM:"Jamaica",JP:"Japan",
  JO:"Jordan",KZ:"Kazakhstan",KE:"Kenya",KR:"South Korea",KW:"Kuwait",
  LV:"Latvia",LB:"Lebanon",LI:"Liechtenstein",LT:"Lithuania",LU:"Luxembourg",
  MO:"Macau",MG:"Madagascar",MY:"Malaysia",MT:"Malta",MX:"Mexico",
  MD:"Moldova",MC:"Monaco",MN:"Mongolia",ME:"Montenegro",MA:"Morocco",
  MZ:"Mozambique",MM:"Myanmar",NP:"Nepal",NL:"Netherlands",NZ:"New Zealand",
  NG:"Nigeria",MK:"North Macedonia",NO:"Norway",OM:"Oman",PK:"Pakistan",
  PA:"Panama",PY:"Paraguay",PE:"Peru",PH:"Philippines",PL:"Poland",
  PT:"Portugal",QA:"Qatar",RO:"Romania",RU:"Russia",SA:"Saudi Arabia",
  RS:"Serbia",SG:"Singapore",SK:"Slovakia",SI:"Slovenia",ZA:"South Africa",
  ES:"Spain",LK:"Sri Lanka",SE:"Sweden",CH:"Switzerland",TW:"Taiwan",
  TH:"Thailand",TN:"Tunisia",TR:"Turkey",UA:"Ukraine",AE:"United Arab Emirates",
  GB:"United Kingdom",US:"United States",UY:"Uruguay",UZ:"Uzbekistan",
  VE:"Venezuela",VN:"Vietnam",XK:"Kosovo",
};

/** Every ISO 3166 country, plus Kosovo's XK, which BICs use. The names above win. */
function countryName(alpha2: string): string | null {
  return ISO_COUNTRIES[alpha2] ?? ALL_ISO_IDENTIFIERS.find((c) => c.alpha_2 === alpha2)?.name ?? null;
}

registerCapability("bank-bic-lookup", async (input: CapabilityInput) => {
  const raw = ((input.bic as string) ?? (input.swift_code as string) ?? (input.task as string) ?? "").trim().toUpperCase().replace(/\s+/g, "");
  if (!raw) throw new Error("'bic' (BIC/SWIFT code) is required.");

  if (!/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(raw)) {
    return {
      output: { bic: raw, valid: false, error: "Invalid BIC format. Must be 8 or 11 alphanumeric characters: 4 bank + 2 country + 2 location + optional 3 branch.", bank_name: null, country: null, is_head_office: null },
      provenance: { source: "algorithmic", fetched_at: new Date().toISOString(), ...NOT_FROM_A_LIST },
    };
  }

  const bankCode = raw.slice(0, 4);
  const countryCode = raw.slice(4, 6);
  const locationCode = raw.slice(6, 8);
  const branchCode = raw.length === 11 ? raw.slice(8, 11) : "XXX";
  const isHeadOffice = branchCode === "XXX";
  const country = countryName(countryCode);

  if (!country) {
    return {
      output: { bic: raw, valid: false, error: `Invalid country code '${countryCode}' in BIC.`, bank_name: null, country: null, is_head_office: null },
      provenance: { source: "algorithmic", fetched_at: new Date().toISOString(), ...NOT_FROM_A_LIST },
    };
  }

  const knownName = KNOWN_BICS[raw.slice(0, 8)] ?? KNOWN_BICS[bankCode + countryCode] ?? null;
  const bankName = knownName ?? bankNameByBic(raw);

  // A well-formed BIC whose bank we do not know is not an answer to "which
  // bank?". Thrown, so it is not charged; "not found" keeps it out of the
  // tool's own failure count on the paths that keep only the message.
  if (!bankName) {
    throw new CapabilityRefusalError(
      `${BANK_NOT_LISTED_PREFIX} for BIC ${raw}. The BIC itself is valid in form: bank code ${bankCode}, country ${country}, ${isHeadOffice ? "head office" : `branch ${branchCode}`}. That does not confirm it is registered or active.`,
      {
        field: "bic",
        fix: "Do not retry the same BIC. Our list holds Austrian and Belgian banks and a limited set of large banks elsewhere.",
        next_step: "Look the BIC up in SWIFT's online BIC search or the national central bank's list of payment participants. To check only the format, use swift-validate.",
      },
    );
  }

  return {
    output: {
      bic: raw, valid: true, bank_code: bankCode, country_code: countryCode,
      location_code: locationCode, branch_code: branchCode,
      bank_name: bankName, country, is_head_office: isHeadOffice,
    },
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
      ...(!knownName && isListCountry(countryCode) ? BANK_LIST_CREDIT[countryCode]
        : NOT_FROM_GLEIF.has(raw.slice(0, 8)) ? NOT_FROM_A_LIST : GLEIF_BIC_LEI_CREDIT),
    },
  };
});
