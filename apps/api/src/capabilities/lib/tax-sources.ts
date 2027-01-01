/** Where the VAT and tax tables come from (vat-rate-lookup, country-tax-rates). */

export const TEDB_URL = "https://ec.europa.eu/taxation_customs/tedb/";

/** The four countries outside the EU whose rates come from their own authority; EU member states come from TEDB. */
export const NATIONAL_TAX_SOURCES: Record<string, { name: string; url: string; licence?: { license: string; license_url: string } }> = {
  // Both tables took the UK rates from GOV.UK on 2026-11-06 (see the source note in each). The page's
  // footer puts its content under the Open Government Licence v3.0, read 2027-01-01. The terms of the
  // other three authorities have not been read, so no licence is named for them.
  GB: {
    name: "HM Revenue & Customs, GOV.UK",
    url: "https://www.gov.uk/vat-rates",
    licence: { license: "Open Government Licence v3.0", license_url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/" },
  },
  NO: { name: "Skatteetaten (Norwegian Tax Administration)", url: "https://www.skatteetaten.no/" },
  CH: { name: "Swiss Federal Tax Administration (FTA)", url: "https://www.estv.admin.ch/" },
  IS: { name: "Skatturinn (Iceland Revenue and Customs)", url: "https://www.skatturinn.is/" },
};
