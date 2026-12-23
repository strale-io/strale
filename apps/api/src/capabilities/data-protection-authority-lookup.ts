import { registerCapability, type CapabilityInput } from "./index.js";

// ─── EU/EEA Data Protection Authority lookup — pure algorithmic ──────────────

interface DpaEntry {
  country_code: string;
  country_name: string;
  authority_name: string;
  website: string;
  // The authority's own complaint page; null where one page would mislead (DE).
  complaint_url: string | null;
  contact_email: string | null;
  phone: string | null;
  address: string;
}

/**
 * Every entry was compared on this date with the EDPB members page
 * (https://www.edpb.europa.eu/about-edpb/our-members_en) and the authority's
 * own website; where the two differ the authority's own site is used and the
 * entry says so. Complaint pages answered HTTP 200 on this date unless a
 * comment names a secondary source. Values marked unverified were kept.
 */
export const DPA_DIRECTORY_AS_OF = "2026-12-23";

export const DPA_DIRECTORY: Record<string, DpaEntry> = {
  AT: {
    country_code: "AT",
    country_name: "Austria",
    authority_name: "Österreichische Datenschutzbehörde",
    website: "https://www.dsb.gv.at",
    // Linked from the authority's own contact page (https://dsb.gv.at/kontakt, read 2026-12-23), which
    // also confirms the email, phone and address. The complaint page itself reset the connection.
    complaint_url: "https://dsb.gv.at/eingabe-an-die-dsb/beschwerde",
    contact_email: "dsb@dsb.gv.at",
    phone: "+43 1 52 152-0",
    address: "Barichgasse 40-42, 1030 Vienna, Austria",
  },
  BE: {
    country_code: "BE",
    country_name: "Belgium",
    authority_name: "Gegevensbeschermingsautoriteit / Autorité de protection des données",
    website: "https://www.dataprotectionauthority.be",
    complaint_url: "https://www.dataprotectionauthority.be/citizen/actions/lodge-a-complaint",
    contact_email: "contact@apd-gba.be",
    phone: "+32 2 274 48 00",
    address: "Rue de la Presse 35, 1000 Brussels, Belgium",
  },
  BG: {
    country_code: "BG",
    country_name: "Bulgaria",
    authority_name: "Commission for Personal Data Protection (CPDP)",
    website: "https://www.cpdp.bg",
    // Secondary source: search index of the authority's own site; its server could not be read from here.
    complaint_url: "https://cpdp.bg/en/lodging-complaints-and-alerts/",
    contact_email: "kzld@cpdp.bg",
    phone: "+359 2 915 3580",
    address: "2 Prof. Tsvetan Lazarov Blvd., 1592 Sofia, Bulgaria",
  },
  CY: {
    country_code: "CY",
    country_name: "Cyprus",
    authority_name: "Commissioner for Personal Data Protection",
    website: "https://www.gov.cy/dataprotection/",
    // Secondary source: search index of the authority's own site; its server could not be read from here.
    complaint_url: "https://www.gov.cy/dataprotection/en/information-for-the-public/lodge-a-complaint/",
    contact_email: "commissioner@dataprotection.gov.cy",
    phone: "+357 22 818 456",
    address: "15 Kypranoros Street, 1061 Nicosia, P.O. Box 23378, 1682 Nicosia, Cyprus",
  },
  CZ: {
    country_code: "CZ",
    country_name: "Czech Republic",
    authority_name: "Úřad pro ochranu osobních údajů (ÚOOÚ)",
    website: "https://uoou.gov.cz",
    complaint_url: "https://uoou.gov.cz/verejnost/stiznost-na-spravce-nebo-zpracovatele",
    contact_email: "posta@uoou.gov.cz",
    phone: "+420 234 665 111",
    address: "Pplk. Sochora 27, 170 00 Prague 7, Czech Republic",
  },
  DE: {
    country_code: "DE",
    country_name: "Germany",
    authority_name: "Der Bundesbeauftragte für den Datenschutz und die Informationsfreiheit (BfDI)",
    website: "https://www.bfdi.bund.de",
    // Null on purpose: BfDI handles federal bodies, telecoms and post; most companies fall under a state (Land) authority.
    complaint_url: null,
    contact_email: "poststelle@bfdi.bund.de",
    phone: "+49 228 997799-0",
    address: "Graurheindorfer Str. 153, 53117 Bonn, Germany",
  },
  DK: {
    country_code: "DK",
    country_name: "Denmark",
    authority_name: "Datatilsynet",
    website: "https://www.datatilsynet.dk",
    complaint_url: "https://www.datatilsynet.dk/english/file-a-complaint",
    contact_email: "dt@datatilsynet.dk",
    phone: "+45 33 19 32 00",
    address: "Carl Jacobsens Vej 35, 2500 Valby, Denmark",
  },
  EE: {
    country_code: "EE",
    country_name: "Estonia",
    authority_name: "Andmekaitse Inspektsioon (AKI)",
    website: "https://www.aki.ee",
    complaint_url: "https://www.aki.ee/meist/vota-uhendust/kaebus-isikuandmete-kaitse-asjas",
    contact_email: "info@aki.ee",
    // https://www.aki.ee/kontakt; the EDPB page still prints the former number.
    phone: "+372 627 4135",
    address: "Tatari 39, 10134 Tallinn, Estonia",
  },
  ES: {
    country_code: "ES",
    country_name: "Spain",
    authority_name: "Agencia Española de Protección de Datos (AEPD)",
    website: "https://www.aepd.es",
    // Secondary source: search index of the authority's own site; its server could not be read from here.
    complaint_url: "https://sedeaepd.gob.es/sede-electronica-web/vistas/infoSede/tramitesCiudadanoReclamaciones.jsf",
    contact_email: "internacional@aepd.es",
    phone: "900 293 183",
    address: "C/ Jorge Juan 6, 28001 Madrid, Spain",
  },
  FI: {
    country_code: "FI",
    country_name: "Finland",
    authority_name: "Tietosuojavaltuutetun toimisto (Office of the Data Protection Ombudsman)",
    website: "https://tietosuoja.fi",
    complaint_url: "https://www.tietosuoja.fi/en/about-us/our-services/report-of-fault-in-personal-data-processing/",
    contact_email: "tietosuoja@om.fi",
    phone: "+358 29 566 6700",
    address: "Lintulahdenkuja 4, 00530 Helsinki, Finland",
  },
  FR: {
    country_code: "FR",
    country_name: "France",
    authority_name: "Commission Nationale de l'Informatique et des Libertés (CNIL)",
    website: "https://www.cnil.fr",
    complaint_url: "https://www.cnil.fr/fr/adresser-une-plainte",
    contact_email: null,
    phone: "+33 1 53 73 22 22",
    address: "3 Place de Fontenoy, TSA 80715, 75334 Paris Cedex 07, France",
  },
  GR: {
    country_code: "GR",
    country_name: "Greece",
    authority_name: "Hellenic Data Protection Authority (HDPA)",
    website: "https://www.dpa.gr",
    complaint_url: "https://www.dpa.gr/el/wizard_kataggelion",
    contact_email: "contact@dpa.gr",
    phone: "+30 210 647 5600",
    address: "Kifissias 1-3, 115 23 Athens, Greece",
  },
  HR: {
    country_code: "HR",
    country_name: "Croatia",
    authority_name: "Agencija za zaštitu osobnih podataka (AZOP)",
    website: "https://azop.hr",
    complaint_url: "https://azop.hr/zahtjev-za-utvrdivanje-povrede-prava/",
    contact_email: "azop@azop.hr",
    phone: "+385 1 4609 000",
    address: "Ulica Metela Ožegovića 16, 10000 Zagreb, Croatia",
  },
  HU: {
    country_code: "HU",
    country_name: "Hungary",
    authority_name: "Nemzeti Adatvédelmi és Információszabadság Hatóság (NAIH)",
    website: "https://www.naih.hu",
    complaint_url: "https://www.naih.hu/online-ugyinditas",
    // The authority's own contact page (naih.hu, 1.1 Kapcsolat); the EDPB page prints another address.
    contact_email: "ugyfelszolgalat@naih.hu",
    phone: "+36 1 391 1400",
    address: "Falk Miksa utca 9-11, 1055 Budapest, Hungary",
  },
  IE: {
    country_code: "IE",
    country_name: "Ireland",
    authority_name: "Data Protection Commission (DPC)",
    website: "https://www.dataprotection.ie",
    complaint_url: "https://forms.dataprotection.ie/contact",
    // Unverified as of 2026-12-23, kept: the DPC's own site gives a web form, not this address.
    contact_email: "info@dataprotection.ie",
    // Unverified as of 2026-12-23, kept.
    phone: "+353 57 868 4800",
    address: "6 Pembroke Row, Dublin 2, D02 X963, Ireland",
  },
  IT: {
    country_code: "IT",
    country_name: "Italy",
    authority_name: "Garante per la protezione dei dati personali",
    website: "https://www.garanteprivacy.it",
    complaint_url: "https://www.garanteprivacy.it/web/guest/home/docweb/-/docweb-display/docweb/4535524",
    // Read on the authority's own home page (https://www.garanteprivacy.it/) on 2026-12-23.
    contact_email: "protocollo@gpdp.it",
    phone: "+39 06 69677 1",
    address: "Piazza Venezia 11, 00187 Rome, Italy",
  },
  LT: {
    country_code: "LT",
    country_name: "Lithuania",
    authority_name: "Valstybinė duomenų apsaugos inspekcija (VDAI)",
    website: "https://vdai.lrv.lt",
    // Secondary source: search index of the authority's own site; its server could not be read from here.
    complaint_url: "https://vdai.lrv.lt/en/structure-and-contacts/handling-of-complaints/",
    contact_email: "ada@ada.lt",
    phone: "+370 5 271 2804",
    address: "L. Sapiegos g. 17, 10312 Vilnius, Lithuania",
  },
  LU: {
    country_code: "LU",
    country_name: "Luxembourg",
    authority_name: "Commission Nationale pour la Protection des Données (CNPD)",
    website: "https://cnpd.public.lu",
    complaint_url: "https://cnpd.public.lu/en/particuliers/faire-valoir/formulaire-plainte.html",
    contact_email: "info@cnpd.lu",
    phone: "+352 26 10 60 1",
    address: "15 Boulevard du Jazz, L-4370 Belvaux, Luxembourg",
  },
  LV: {
    country_code: "LV",
    country_name: "Latvia",
    authority_name: "Datu valsts inspekcija (Data State Inspectorate)",
    website: "https://www.dvi.gov.lv",
    // Secondary source: search index of the authority's own site; its server could not be read from here.
    complaint_url: "https://www.dvi.gov.lv/en/services/complaint-concerning-processing-personal-data",
    contact_email: "pasts@dvi.gov.lv",
    phone: "+371 67 22 31 31",
    address: "Elijas iela 17, Riga, LV-1050, Latvia",
  },
  MT: {
    country_code: "MT",
    country_name: "Malta",
    authority_name: "Office of the Information and Data Protection Commissioner (IDPC)",
    website: "https://idpc.org.mt",
    complaint_url: "https://idpc.org.mt/file-a-complaint/",
    contact_email: "idpc.info@idpc.org.mt",
    phone: "+356 2328 7100",
    address: "Floor 2, Airways House, High Street, Sliema, SLM 1549, Malta",
  },
  NL: {
    country_code: "NL",
    country_name: "Netherlands",
    authority_name: "Autoriteit Persoonsgegevens (AP)",
    website: "https://autoriteitpersoonsgegevens.nl",
    complaint_url: "https://www.autoriteitpersoonsgegevens.nl/en/submitting-a-tip-off-or-a-complaint-to-the-ap",
    contact_email: null,
    phone: "+31 70 888 85 00",
    address: "PO Box 93374, 2509 AJ The Hague (post); Hoge Nieuwstraat 8, 2514 EL The Hague (visits by appointment), Netherlands",
  },
  PL: {
    country_code: "PL",
    country_name: "Poland",
    authority_name: "Urząd Ochrony Danych Osobowych (UODO)",
    website: "https://uodo.gov.pl",
    // Secondary source: search index of the authority's own site; its server could not be read from here.
    complaint_url: "https://uodo.gov.pl/en/681/2080",
    contact_email: "kancelaria@uodo.gov.pl",
    phone: "+48 22 531 03 00",
    address: "ul. Stanisława Moniuszki 1A, 00-014 Warsaw, Poland",
  },
  PT: {
    country_code: "PT",
    country_name: "Portugal",
    authority_name: "Comissão Nacional de Proteção de Dados (CNPD)",
    website: "https://www.cnpd.pt",
    complaint_url: "https://www.cnpd.pt/cidadaos/participacoes/",
    contact_email: "geral@cnpd.pt",
    phone: "+351 21 392 84 00",
    address: "Av. D. Carlos I, 134, 1º, 1200-651 Lisbon, Portugal",
  },
  RO: {
    country_code: "RO",
    country_name: "Romania",
    authority_name: "Autoritatea Națională de Supraveghere a Prelucrării Datelor cu Caracter Personal (ANSPDCP)",
    website: "https://www.dataprotection.ro",
    complaint_url: "https://www.dataprotection.ro/?page=Plangeri_pagina_principala",
    contact_email: "anspdcp@dataprotection.ro",
    phone: "+40 318 059 211",
    address: "B-dul G-ral. Gheorghe Magheru nr. 28-30, Sector 1, 010336 Bucharest, Romania",
  },
  SE: {
    country_code: "SE",
    country_name: "Sweden",
    authority_name: "Integritetsskyddsmyndigheten (IMY)",
    website: "https://www.imy.se",
    complaint_url: "https://www.imy.se/en/individuals/forms-and-e-services/report-incorrect-processing-of-your-personal-data/",
    contact_email: "imy@imy.se",
    phone: "+46 8 657 61 00",
    address: "Fleminggatan 14, plan 7, Box 8114, 104 20 Stockholm, Sweden",
  },
  SI: {
    country_code: "SI",
    country_name: "Slovenia",
    authority_name: "Informacijski pooblaščenec (Information Commissioner)",
    website: "https://www.ip-rs.si",
    complaint_url: "https://www.ip-rs.si/en/data-protection/how-to-file-an-application/",
    contact_email: "gp.ip@ip-rs.si",
    phone: "+386 1 230 97 30",
    address: "Dunajska cesta 22, 1000 Ljubljana, Slovenia",
  },
  SK: {
    country_code: "SK",
    country_name: "Slovakia",
    authority_name: "Úrad na ochranu osobných údajov Slovenskej republiky",
    website: "https://dataprotection.gov.sk",
    complaint_url: "https://dataprotection.gov.sk/sk/ine/vyhladavanie-sluzby-formulara-elektronicku-komunikaciu/podavanie-navrhu-zacatie-konania/",
    contact_email: "statny.dozor@pdp.gov.sk",
    phone: "+421 2 323 132 14",
    address: "Galvaniho 7/B, 821 04 Bratislava, Slovakia",
  },
  // EEA countries (non-EU)
  IS: {
    country_code: "IS",
    country_name: "Iceland",
    authority_name: "Persónuvernd",
    website: "https://www.personuvernd.is",
    complaint_url: "https://island.is/kvortun-til-personuverndar",
    // https://island.is/s/personuvernd
    contact_email: "postur@personuvernd.is",
    phone: "+354 510 9600",
    address: "Laugavegur 166, 105 Reykjavik, Iceland",
  },
  LI: {
    country_code: "LI",
    country_name: "Liechtenstein",
    authority_name: "Datenschutzstelle Fürstentum Liechtenstein",
    website: "https://www.datenschutzstelle.li",
    complaint_url: "https://www.datenschutzstelle.li/services-und-downloads/formulare",
    contact_email: "info.dss@llv.li",
    phone: "+423 236 60 90",
    address: "Kirchstrasse 8, 9490 Vaduz, Liechtenstein",
  },
  NO: {
    country_code: "NO",
    country_name: "Norway",
    authority_name: "Datatilsynet",
    website: "https://www.datatilsynet.no",
    complaint_url: "https://www.datatilsynet.no/en/about-us/contact-us/how-to-complain-to-the-norwegian-dpa/",
    contact_email: "postkasse@datatilsynet.no",
    phone: "+47 22 39 69 00",
    // Postcode from the authority's own page; the EDPB page prints 0150.
    address: "Postboks 458 Sentrum, 0105 Oslo, Norway",
  },
};

// Country name to code mapping for fuzzy lookup
const COUNTRY_NAME_MAP: Record<string, string> = {
  austria: "AT", belgium: "BE", bulgaria: "BG", cyprus: "CY",
  "czech republic": "CZ", czechia: "CZ", germany: "DE", denmark: "DK",
  estonia: "EE", spain: "ES", finland: "FI", france: "FR",
  greece: "GR", croatia: "HR", hungary: "HU", ireland: "IE",
  italy: "IT", lithuania: "LT", luxembourg: "LU", latvia: "LV",
  malta: "MT", netherlands: "NL", holland: "NL", poland: "PL",
  portugal: "PT", romania: "RO", sweden: "SE", slovenia: "SI",
  slovakia: "SK", iceland: "IS", liechtenstein: "LI", norway: "NO",
};

function resolveCountryCode(input: string): string | null {
  const trimmed = input.trim().toUpperCase();

  // Direct code match
  if (DPA_DIRECTORY[trimmed]) return trimmed;

  // Country name match
  const lower = input.trim().toLowerCase();
  const code = COUNTRY_NAME_MAP[lower];
  if (code) return code;

  // No substring matching: "US" must not become Austria, "man" must not become
  // Romania. Only an exact ISO code or an exact country name resolves.
  return null;
}

registerCapability("data-protection-authority-lookup", async (input: CapabilityInput) => {
  const rawCode = ((input.country_code as string) ?? "").trim();
  const rawCountry = ((input.country as string) ?? "").trim();
  const rawTask = ((input.task as string) ?? "").trim();

  const searchInput = rawCode || rawCountry || rawTask;

  if (!searchInput) {
    throw new Error(
      "'country_code' or 'country' is required. Provide an EU/EEA country code (e.g. 'SE', 'DE', 'FR') or country name.",
    );
  }

  const code = resolveCountryCode(searchInput);

  if (!code || !DPA_DIRECTORY[code]) {
    // Return list of supported countries
    const supported = Object.keys(DPA_DIRECTORY).sort().join(", ");
    throw new Error(
      `No DPA found for "${searchInput}". Supported EU/EEA country codes: ${supported}`,
    );
  }

  const dpa = DPA_DIRECTORY[code];

  return {
    output: { ...dpa },
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
    },
  };
});
