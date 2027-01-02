/**
 * The call behind each example written by hand in a manifest: what is sent, and
 * what the source answers. All of it is invented or reserved for documentation.
 * manifest-examples.run.test.ts gives this to the real tool and compares its
 * answer with the manifest's example, field by field and at every depth.
 * Two such tools are left out: flight-status and ip-risk-score are switched off
 * (DEACTIVATED), so nobody can call them or see their example. Add them here
 * when they come back.
 */
export interface ExampleCall {
  input: Record<string, unknown>;
  /** Address of a source (or how it starts) -> its answer. Text is sent as it is, anything else as JSON. */
  web?: Record<string, unknown>;
  /** Hosts that receive the domain's mail, in order. */
  mx?: string[];
  /** What the language model answers. */
  llm?: string;
  /** Rows of the places index, which runs in a process of its own. */
  places?: unknown;
  /** Pages read by the OCR engine. */
  ocr?: unknown;
  /** Other tools this one calls. */
  uses?: string[];
}

const COMPANY = "Example Company (invented)";
const COMPANIES_HOUSE = "https://api.company-information.service.gov.uk/company/00000000";
const RDAP = {
  "https://data.iana.org/rdap/dns.json": { services: [[["com"], ["https://rdap.verisign.com/com/v1/"]]] },
  "https://rdap.verisign.com/com/v1/domain/example.com": {
    ldhName: "EXAMPLE.COM",
    events: [
      { eventAction: "registration", eventDate: "1995-08-14T04:00:00Z" },
      { eventAction: "expiration", eventDate: "2026-08-13T04:00:00Z" },
    ],
    entities: [{ roles: ["registrar"], vcardArray: ["vcard", [["fn", {}, "text", "Example Registrar"]]] }],
  },
};
const GEOAPIFY = {
  "https://api-eu.geoapify.com/v1/geocode/search": {
    results: [{
      lat: 10.5, lon: 20.5, formatted: "1 Example Street, 00000 Exampleton, Exampleland", result_type: "building",
      housenumber: "1", street: "Example Street", city: "Exampleton", postcode: "00000", country: "Exampleland", country_code: "xx",
      rank: { importance: 0.5, confidence: 0.95, match_type: "full_match" },
      bbox: { lat1: 10.49, lat2: 10.51, lon1: 20.49, lon2: 20.51 },
    }],
  },
};
// The check digits are right, or the tool would refuse it. No company has it.
const LEI = "0000EXAMPLE000000086";
// The npm registry takes no new names with capitals in them, and has none by this one.
const PACKAGE = {
  "https://registry.npmjs.org/Example-Package-Name": {
    name: "Example-Package-Name", "dist-tags": { latest: "1.0.0" },
    description: "An invented package that shows what the answer looks like.", homepage: "https://example.com/docs",
    repository: { type: "git", url: "git+https://example.com/example-package-name.git" }, license: "MIT",
    author: { name: "Jane Example" }, maintainers: [{ name: "jane-example" }],
    readme: "# Example-Package-Name\n\nAn invented package.\n", readmeFilename: "README.md",
    time: { created: "2025-01-01T00:00:00.000Z", "0.9.0": "2025-01-01T00:00:00.000Z", "1.0.0": "2025-10-01T00:00:00.000Z" },
    versions: {
      "0.9.0": { name: "Example-Package-Name", version: "0.9.0", _npmUser: { name: "jane-example" } },
      "1.0.0": {
        name: "Example-Package-Name", version: "1.0.0", _npmUser: { name: "jane-example" },
        description: "An invented package that shows what the answer looks like.", homepage: "https://example.com/docs",
        repository: { type: "git", url: "git+https://example.com/example-package-name.git" }, license: "MIT",
        author: { name: "Jane Example" }, maintainers: [{ name: "jane-example" }],
      },
    },
  },
};
const mail = ["mx1.example.com", "mx2.example.com"];

export const EXAMPLE_CALLS: Record<string, ExampleCall> = {
  "address-geocode": { input: { address: "1 Example Street, Exampleton" }, web: GEOAPIFY },
  "address-validate": { input: { address: "1 Example Street, Exampleton" }, web: GEOAPIFY },
  "adverse-media-check": {
    input: { name: "Example Company (invented) Ltd" },
    web: {
      "https://api.dilisense.com/v1/media/checkEntity": {
        timestamp: "2026-01-01T09:00:00Z", total_hits: 2,
        news_exposures: {
          financial_crime: { category: "financial_crime", hits: 1, articles: [{ timestamp: "2025-11-01T09:00:00", id: "1", language: "en", headline: "Invented headline: Example Company (invented) Ltd accused of fraud", source_link: "https://example.com/invented-article-1", body: "" }] },
          regulatory: { category: "regulatory", hits: 1, articles: [{ timestamp: "2025-12-01T09:00:00", id: "2", language: "en", headline: "Invented headline: Example Company (invented) Ltd fined by a regulator", source_link: "https://example.com/invented-article-2", body: "" }] },
        },
      },
    },
  },
  "age-verify": { input: { date_of_birth: "2000-01-01", minimum_age: 18 } },
  "aml-risk-score": { input: { entity_name: COMPANY, entity_type: "company", country_code: "GB", adverse_media_match: true } },
  "beneficial-ownership-lookup": {
    input: { company_number: "00000000" },
    web: {
      [COMPANIES_HOUSE]: { company_name: "EXAMPLE COMPANY (INVENTED) LTD", company_status: "active" },
      [`${COMPANIES_HOUSE}/persons-with-significant-control`]: {
        items: [{
          name: "Jane Example", kind: "individual-person-with-significant-control", nationality: "British", country_of_residence: "United Kingdom",
          date_of_birth: { month: 1, year: 1970 }, natures_of_control: ["ownership-of-shares-75-to-100-percent"], notified_on: "2020-01-01",
        }],
      },
    },
  },
  "company-news": {
    input: { company_name: COMPANY },
    web: {
      "https://api.gdeltproject.org/api/v2/doc/doc": {
        articles: [{
          title: `${COMPANY} opens a second warehouse`, url: "https://news.example.com/second-warehouse", domain: "news.example.com",
          language: "English", sourcecountry: "United Kingdom", seendate: "20260101T090000Z", socialimage: "",
        }],
      },
    },
  },
  "credit-score-band": { input: { score: 750 } },
  "cz-bank-account-validate": { input: { account: "19-2000145399/0800" } },
  "cz-birth-number-validate": { input: { birth_number: "000101/0001" } },
  "cz-company-data": {
    input: { company_name: `${COMPANY} s.r.o.` },
    llm: `${COMPANY} s.r.o.`,
    web: {
      "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/vyhledat": { pocetCelkem: 1, ekonomickeSubjekty: [{ ico: "00000000", obchodniJmeno: `${COMPANY} s.r.o.` }] },
      "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty/00000000": {
        ico: "00000000", obchodniJmeno: `${COMPANY} s.r.o.`, sidlo: { textovaAdresa: "Example Street 1, 00000 Exampleton" }, pravniForma: "112",
        datumVzniku: "2020-01-01", datumAktualizace: "2025-01-01", dic: "CZ00000000", czNace2008: ["62010"], primarniZdroj: "ros",
        seznamRegistraci: { stavZdrojeRos: "AKTIVNI", stavZdrojeVr: "AKTIVNI" },
      },
      "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty-vr/00000000": {
        icoId: "00000000",
        zaznamy: [{
          primarniZaznam: true, stavSubjektu: "AKTIVNI",
          statutarniOrgany: [{
            typOrganu: "STATUTARNI_ORGAN", nazevOrganu: "Statutární orgán",
            clenoveOrganu: [{
              typAngazma: "STATUTARNI_ORGAN_CLEN", clenstvi: { funkce: { nazev: "jednatel", vznikFunkce: "2020-01-01" } },
              fyzickaOsoba: { jmeno: "Jane", prijmeni: "Example", statniObcanstvi: "CZ" },
            }],
          }],
          zpusobJednani: [{ zpusobJednani: "Společnost zastupuje jednatel samostatně." }],
        }],
      },
    },
  },
  // I and O are never used, so nobody can have this ID.
  "cz-datova-schranka-id-validate": { input: { id: "abcdio2" } },
  "cz-unreliable-vat-payer": {
    input: { dic: "CZ00000000" },
    web: {
      "https://adisrws.mfcr.cz/dpr/axis2/services/rozhraniCRPDPH.rozhraniCRPDPHSOAP": `<StatusNespolehlivyPlatceRozsirenyResponse>
        <status odpovedGenerovana="2026-01-01" statusCode="0" statusText="OK"/>
        <statusPlatceDPH dic="00000000" nespolehlivyPlatce="NE" cisloFu="000"><zverejneneUcty>
        <ucet datumZverejneni="2020-01-01"><standardniUcet cislo="0000000000" kodBanky="0000"/></ucet>
        </zverejneneUcty></statusPlatceDPH></StatusNespolehlivyPlatceRozsirenyResponse>`,
    },
  },
  "document-ocr": {
    input: { url: "https://example.com/invoice.png", max_pages: 1 },
    web: { "https://example.com/invoice.png": "image" },
    ocr: {
      pages: [{ page_number: 1, status: "ok", text: "EXAMPLE INVOICE\n\nInvoice number 0001\nTotal 100.00 EUR", mean_confidence: 95.5, word_count: 8 }],
      total_pages: 1, pdf_parts: [], pdf_omitted_from_page: null, stopped_by_time_budget: false,
    },
  },
  "domain-age-check": { input: { domain: "example.com" }, web: RDAP },
  "domain-contact-extract": {
    input: { domain: "example.com" },
    web: {
      "https://example.com/": `<a href="/contact">Contact</a>`,
      "https://example.com/contact": `info@example.com support@example.com jane.example@example.com
        <a href="tel:+442079460123">Call us</a>
        <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","address":{"@type":"PostalAddress",
          "streetAddress":"1 Example Street","addressLocality":"Exampleton","postalCode":"00000"}}</script>`,
    },
  },
  "ecb-interest-rates": {
    input: {},
    web: {
      "https://fred.stlouisfed.org/graph/fredgraph.csv?id=ECBMRRFR": "observation_date,ECBMRRFR\n2026-01-01,1.00",
      "https://fred.stlouisfed.org/graph/fredgraph.csv?id=ECBDFR": "observation_date,ECBDFR\n2026-01-01,0.50",
      "https://fred.stlouisfed.org/graph/fredgraph.csv?id=ECBMLFR": "observation_date,ECBMLFR\n2026-01-01,1.50",
    },
  },
  "email-finder": {
    input: { domain: "example.com", first_name: "Jane", last_name: "Example" }, mx: mail,
    web: { "https://example.com": "Write to test.person@example.com" },
  },
  "email-pattern-discover": { input: { domain: "example.com" }, mx: mail, web: { "https://example.com": "Write to info@example.com" } },
  "email-reputation-score": { input: { email: "info@example.com" }, mx: mail },
  "entity-resolve": {
    input: { identifier: LEI },
    web: {
      [`https://api.gleif.org/api/v1/lei-records/${LEI}`]: {
        meta: { goldenCopy: { publishDate: "2026-01-01T00:00:00Z" } },
        data: {
          attributes: {
            lei: LEI, bic: null, registration: { status: "ISSUED" },
            entity: {
              legalName: { name: `${COMPANY} Ltd` }, jurisdiction: "GB", legalForm: { id: "H0PO" }, registeredAt: { id: "RA000585" }, registeredAs: "00000000", status: "ACTIVE",
              legalAddress: { language: "en", addressLines: ["1 Example Street"], city: "Exampleton", region: null, country: "GB", postalCode: "ZZ99 9ZZ" },
              headquartersAddress: { country: "GB" },
            },
          },
        },
      },
      [`https://api.gleif.org/api/v1/lei-records/${LEI}/isins`]: { data: [], meta: { pagination: { total: 0 } } },
    },
  },
  "eurostat-data": {
    input: { dataset: "demo_pjan", filters: { geo: "SE", age: "TOTAL", sex: "T" }, since_period: "2023", until_period: "2024" },
    web: {
      "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/demo_pjan": {
        version: "2.0", class: "dataset", label: "Population on 1 January by age and sex (invented figures)", source: "ESTAT", updated: "2026-01-01T00:00:00+0000",
        id: ["freq", "unit", "age", "sex", "geo", "time"], size: [1, 1, 1, 1, 1, 2], value: { 0: 1000, 1: 1100 },
        dimension: {
          freq: { label: "Time frequency", category: { index: { A: 0 }, label: { A: "Annual" } } },
          unit: { label: "Unit of measure", category: { index: { NR: 0 }, label: { NR: "Number" } } },
          age: { label: "Age class", category: { index: { TOTAL: 0 }, label: { TOTAL: "Total" } } },
          sex: { label: "Sex", category: { index: { T: 0 }, label: { T: "Total" } } },
          geo: { label: "Geopolitical entity (reporting)", category: { index: { SE: 0 }, label: { SE: "Sweden" } } },
          time: { label: "Time", category: { index: { 2023: 0, 2024: 1 }, label: { 2023: "2023", 2024: "2024" } } },
        },
      },
    },
  },
  "german-company-data": {
    input: { company_id: "DE-HRB-X0000-000000" },
    web: {
      "https://api.openregister.de/v1/company/DE-HRB-X0000-000000": {
        id: "DE-HRB-X0000-000000", status: "active", name: { name: `${COMPANY} GmbH`, legal_form: "gmbh" }, legal_form: "gmbh",
        register: { register_type: "HRB", register_number: "000000", register_court: "Berlin (Charlottenburg)" },
        address: { street: "Example Street 1", postal_code: "00000", city: "Exampleton", country: "DE" },
        purpose: { purpose: "Trade in example goods." }, capital: { amount: 25000, currency: "EUR" },
        representation: [{ name: "Jane Example", role: "DIRECTOR", type: "natural_person" }],
        incorporated_at: "2020-01-01", terminated_at: null, insolvencies: [], industry_codes: [], lei: null,
      },
    },
  },
  "greek-company-data": {
    input: { gemi_number: "000000000000" },
    web: {
      "https://opendata-api.businessportal.gr/api/opendata/v1/companies/000000000000": {
        arGemi: "000000000000", afm: "000000000", coNameEl: "EXAMPLE COMPANY (INVENTED) S.A.", legalType: { descr: "ΑΕ" }, status: { descr: "Ενεργή" },
        incorporationDate: "2020-01-01", street: "EXAMPLE STREET", streetNumber: "1", zipCode: "00000", city: "EXAMPLETON", isBranch: false,
        activities: [{ type: "Κύρια", activity: { id: "62.01", descr: "Computer programming activities" } }],
        persons: [{ personName: "Jane Example", role: "Πρόεδρος" }],
      },
    },
  },
  "iban-to-bank": { input: { iban: "DE89370400440532013000" } },
  "id-number-validate": { input: { id_number: "121212-1212", country_code: "SE" } },
  "insolvency-check": {
    input: { company_name: `${COMPANY} Ltd`, company_number: "00000000", country_code: "GB" },
    web: {
      [`${COMPANIES_HOUSE}/insolvency`]: {
        cases: [{
          type: "creditors-voluntary-liquidation", dates: [{ type: "wound-up-on", date: "2025-01-01" }],
          practitioners: [{ name: "Jane Example", role: "practitioner", appointed_on: "2025-01-01" }],
        }],
      },
    },
  },
  "invoice-counterparty-check": {
    input: { tax_id: "FI00000000", company_name: "Example Company (invented) Oy" },
    uses: ["vat-validate", "company-status-check", "finnish-company-data", "sanctions-check"],
    web: {
      "https://ec.europa.eu/taxation_customs/vies/services/checkVatService":
        "<checkVatResponse><valid>true</valid><name>Example Company (invented) Oy</name><address>Example Street 1, 00000 Exampleton</address></checkVatResponse>",
      "https://avoindata.prh.fi/opendata-ytj-api/v3/companies": {
        companies: [{ businessId: { value: "0000000-0" }, names: [{ type: "1", name: "Example Company (invented) Oy" }], status: "2", registrationDate: "2020-01-01" }],
      },
      "https://api.dilisense.com/v1/checkEntity": { found_records: [] },
    },
  },
  "japanese-company-data": {
    input: { company_name: "見本株式会社（実在しません）" },
    web: {
      "https://api.houjin-bangou.nta.go.jp/4/name": `<corporations><lastUpdateDate>2025-01-01</lastUpdateDate><count>1</count><divideNumber>1</divideNumber><divideSize>1</divideSize><corporation>
        <corporateNumber>0000000000000</corporateNumber><process>01</process><kind>301</kind><name>見本株式会社（実在しません）</name><prefectureName>東京都</prefectureName><cityName>千代田区</cityName>
        <streetNumber>見本町１番地</streetNumber><postCode>0000000</postCode><assignmentDate>2020-01-01</assignmentDate><updateDate>2025-01-01</updateDate><latest>1</latest>
        <enName>Example Company (invented) Co., Ltd.</enName><furigana>ミホン</furigana><hihyoji>0</hihyoji></corporation></corporations>`,
    },
  },
  "nordic-statistics": {
    input: { office: "SSB", table: "07459", filters: { Region: "0", ContentsCode: "Personer1", Tid: "2024" } },
    web: {
      "https://data.ssb.no/api/v0/en/table/07459": {
        title: "07459: Population", variables: [{ code: "Region" }, { code: "ContentsCode" }, { code: "Tid", time: true, values: ["2024"] }],
        class: "dataset", label: "07459: Population, by region, contents and year (invented figures)", updated: "2026-01-01T07:00:00Z",
        id: ["Region", "ContentsCode", "Tid"], size: [1, 1, 1], value: [1000],
        dimension: {
          Region: { label: "region", category: { index: { 0: 0 }, label: { 0: "The whole country" } } },
          ContentsCode: { label: "contents", category: { index: { Personer1: 0 }, label: { Personer1: "Persons" } } },
          Tid: { label: "year", category: { index: { 2024: 0 }, label: { 2024: "2024" } } },
        },
      },
    },
  },
  "officer-search": {
    input: { company_number: "00000000", country: "GB" },
    web: {
      [COMPANIES_HOUSE]: { company_name: "EXAMPLE COMPANY (INVENTED) LTD" },
      [`${COMPANIES_HOUSE}/officers`]: {
        items: [
          { name: "EXAMPLE, Jane", officer_role: "director", appointed_on: "2020-01-01", nationality: "British" },
          { name: "EXAMPLE, John", officer_role: "secretary", appointed_on: "2020-01-01", resigned_on: "2024-01-01" },
        ],
      },
    },
  },
  "package-docs": { input: { ecosystem: "npm", package: "Example-Package-Name" }, web: PACKAGE },
  "package-security-audit": {
    input: { ecosystem: "npm", name: "Example-Package-Name" },
    web: { ...PACKAGE, "https://api.osv.dev/v1/query": {}, "https://api.deps.dev/v3alpha/systems/npm/packages/Example-Package-Name/versions/": { licenses: ["MIT"], links: [], attestations: [], dependencyCount: 0 } },
  },
  "phone-type-detect": { input: { phone: "+44 20 7946 0123" } },
  "phone-validate": { input: { phone_number: "+44 20 7946 0123" } },
  "places-search": {
    input: { latitude: 10.5, longitude: 20.5, radius_m: 500, query: "pharmacy", limit: 5 },
    places: {
      release: "2026-01-01.0", files_scanned: 1,
      rows: [{
        id: "00000000-0000-0000-0000-000000000000", name: "Example Pharmacy", category: "pharmacy_and_drug_store", taxonomy: "pharmacy", brand: null,
        address: { freeform: "1 Example Street", locality: "Exampleton", postcode: "00000", region: null, country: "XX" },
        latitude: 10.501, longitude: 20.5, distance_m: 111, confidence: 0.9, operating_status: "open",
        phones: ["+44 20 7946 0123"], websites: ["https://example.com"], sources: [{ dataset: "Overture", license: "CDLA-Permissive-2.0" }],
      }],
    },
  },
  "postal-code-lookup": {
    input: { postal_code: "00000", country_code: "US" },
    web: {
      "https://api.zippopotam.us/us/00000": {
        "post code": "00000", country: "United States", "country abbreviation": "US",
        places: [{ "place name": "Exampleton", state: "Example State", "state abbreviation": "EX", latitude: "10.5", longitude: "20.5" }],
      },
    },
  },
  "sec-filing-events": {
    input: { cik: "0000000000" },
    web: {
      "https://data.sec.gov/submissions/CIK0000000000.json": {
        name: "Example Company (invented) Inc.", tickers: ["EXAMPLE"], exchanges: ["Nasdaq"], sic: "7372", sicDescription: "Services-Prepackaged Software", stateOfIncorporation: "DE",
        filings: { recent: { form: ["8-K", "10-Q"], filingDate: ["2026-01-01", "2025-11-01"], accessionNumber: ["0000000000-26-000001", "0000000000-25-000009"], primaryDocument: ["example.htm", "example-10q.htm"], items: ["2.02", ""] } },
      },
    },
  },
  "slovak-company-data": {
    input: { ico: "00000000" },
    web: {
      "https://api.statistics.sk/rpo/v1/search?identifier=00000000": { results: [{ id: 0 }] },
      "https://api.statistics.sk/rpo/v1/entity/0": {
        id: 0, dbModificationDate: "2025-01-01", establishment: "2020-01-01",
        identifiers: [{ value: "00000000", validFrom: "2020-01-01" }], fullNames: [{ value: `${COMPANY} s. r. o.`, validFrom: "2020-01-01" }],
        addresses: [{ validFrom: "2020-01-01", street: "Example Street", buildingNumber: "1", postalCodes: ["00000"], municipality: { value: "Exampleton" }, country: { value: "Slovenská republika" } }],
        legalForms: [{ validFrom: "2020-01-01", value: { value: "Spoločnosť s ručením obmedzeným", code: "112" } }],
        statutoryBodies: [{ validFrom: "2020-01-01", personName: { formatedName: "Jane Example" }, stakeholderType: { value: "Konateľ", code: "3" } }],
        sourceRegister: { value: { value: "Obchodný register" }, registrationOffices: [{ value: "Mestský súd Bratislava III", validFrom: "2020-01-01" }], registrationNumbers: [{ value: "Sro/00000/B", validFrom: "2020-01-01" }] },
        statisticalCodes: { mainActivity: { value: "Počítačové programovanie", code: "6201" } },
      },
    },
  },
  "tax-id-validate": { input: { tax_id: "SE123456789001" } },
  "uk-filing-events": {
    input: { company_number: "00000000" },
    web: {
      [COMPANIES_HOUSE]: {
        company_name: "EXAMPLE COMPANY (INVENTED) LTD", company_status: "active", type: "ltd", date_of_creation: "2020-01-01", sic_codes: ["62012"],
        registered_office_address: { address_line_1: "1 Example Street", locality: "Exampleton", postal_code: "ZZ99 9ZZ" },
      },
      [`${COMPANIES_HOUSE}/filing-history`]: {
        total_count: 1,
        items: [{ date: "2026-01-01", type: "CS01", category: "confirmation-statement", description: "confirmation-statement-with-no-updates", description_values: { made_up_date: "2026-01-01" } }],
      },
    },
  },
  "website-to-company": {
    input: { url: "https://example.com" }, uses: ["meta-extract", "whois-lookup"], llm: COMPANY,
    web: { ...RDAP, "https://example.com": `<html><head><title>${COMPANY} | Home</title></head><body>Welcome</body></html>` },
  },
  "youtube-summarize": {
    // YouTube never ends an ID in 1, so there is no such video.
    input: { url: "https://www.youtube.com/watch?v=EXAMPLEVID1" },
    web: {
      "https://www.youtube.com/watch?v=EXAMPLEVID1": `{"captions": {"playerCaptionsTracklistRenderer": {"captionTracks": [{"baseUrl": "https://www.youtube.com/api/timedtext?v=EXAMPLEVID1"}]}}}`,
      "https://www.youtube.com/api/timedtext?v=EXAMPLEVID1": `<transcript>${`<text start="0" dur="1">${"Pick a pot one size larger. ".repeat(10).trim()}</text>`.repeat(10)}</transcript>`,
      "https://www.youtube.com/oembed": { title: "How to repot a houseplant (example)", author_name: "Example Channel" },
    },
    llm: JSON.stringify({
      title: "How to repot a houseplant (example)", channel: "Example Channel",
      summary: "The presenter shows how to move a houseplant to a larger pot. They explain how to choose the pot and soil, loosen the roots and water the plant afterwards.",
      key_points: ["Pick a pot one size larger", "Loosen the roots before planting", "Water well after repotting"],
      topics: ["gardening", "houseplants"], sentiment: "educational", recommended_for: "People who are new to keeping houseplants",
    }),
  },
};
