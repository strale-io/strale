/**
 * Shared syntax rules; none of these formats currently implements a checksum.
 *
 * Checked on TAX_FORMATS_CHECKED_ON: BR (Receita Federal, "CNPJ alfanumérico":
 * letters A-Z and digits in the first twelve places, two check digits, issued
 * from July 2026) and SG (UEN structures in the OECD's Singapore TIN sheet; the
 * numbers IRAS issues start with M), and the EU rows (HMRC's table, gov.uk, "VAT
 * EU country codes, VAT numbers and VAT in other languages": the Spanish first
 * and last character are not both digits, the French key has no O or I). The
 * other rows were not checked again.
 */
export const TAX_FORMATS_CHECKED_ON = "2026-12-24";

interface TaxIdFormat {
  name: string;
  pattern: RegExp;
  checksum?: (id: string) => boolean;
}

export const TAX_FORMATS: Record<string, TaxIdFormat> = {
  SE: { name: "Momsregistreringsnummer", pattern: /^SE\d{12}$/ },
  FI: { name: "ALV-numero", pattern: /^FI\d{8}$/ },
  NO: { name: "MVA-nummer", pattern: /^NO\d{9}MVA$|^\d{9}$/ },
  DK: { name: "CVR/SE-nummer", pattern: /^DK\d{8}$|^\d{8}$/ },
  DE: { name: "USt-IdNr", pattern: /^DE\d{9}$/ },
  FR: { name: "Numéro TVA", pattern: /^FR[A-HJ-NP-Z0-9]{2}\d{9}$/ },
  GB: { name: "VAT Number", pattern: /^GB\d{9}$|^GB\d{12}$|^GBGD\d{3}$|^GBHA\d{3}$/ },
  NL: { name: "BTW-nummer", pattern: /^NL\d{9}B\d{2}$/ },
  BE: { name: "BTW-nummer", pattern: /^BE[01]\d{9}$/ },
  AT: { name: "UID-Nummer", pattern: /^ATU\d{8}$/ },
  IT: { name: "Partita IVA", pattern: /^IT\d{11}$/ },
  ES: { name: "NIF/CIF", pattern: /^ES(?!\d{9}$)[A-Z0-9]\d{7}[A-Z0-9]$/ },
  PT: { name: "NIF", pattern: /^PT\d{9}$/ },
  PL: { name: "NIP", pattern: /^PL\d{10}$/ },
  CZ: { name: "DIČ", pattern: /^CZ\d{8,10}$/ },
  IE: { name: "VAT Number", pattern: /^IE\d{7}[A-Z]{1,2}$|^IE\d[A-Z+*]\d{5}[A-Z]$/ },
  HU: { name: "ANUM", pattern: /^HU\d{8}$/ },
  RO: { name: "CIF", pattern: /^RO\d{2,10}$/ },
  BG: { name: "ИН по ЗДДС", pattern: /^BG\d{9,10}$/ },
  HR: { name: "OIB", pattern: /^HR\d{11}$/ },
  EE: { name: "KMKR number", pattern: /^EE\d{9}$/ },
  LV: { name: "PVN reģistrācijas numurs", pattern: /^LV\d{11}$/ },
  LT: { name: "PVM mokėtojo kodas", pattern: /^LT\d{9}$|^LT\d{12}$/ },
  SI: { name: "Davčna številka", pattern: /^SI\d{8}$/ },
  SK: { name: "IČ DPH", pattern: /^SK\d{10}$/ },
  MT: { name: "VAT Number", pattern: /^MT\d{8}$/ },
  CY: { name: "ΦΠΑ", pattern: /^CY\d{8}[A-Z]$/ },
  LU: { name: "TVA", pattern: /^LU\d{8}$/ },
  GR: { name: "ΑΦΜ", pattern: /^EL\d{9}$/ },
  CH: { name: "MWST/TVA/IVA", pattern: /^CHE\d{9}(MWST|TVA|IVA)$|^CHE-\d{3}\.\d{3}\.\d{3}\s?(MWST|TVA|IVA)$/ },
  US: { name: "EIN", pattern: /^\d{2}-?\d{7}$/ },
  CA: { name: "BN/GST", pattern: /^\d{9}RT\d{4}$|^\d{9}$/ },
  AU: { name: "ABN", pattern: /^\d{11}$/ },
  IN: { name: "GSTIN", pattern: /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/ },
  // BR and twelve digits is a CNPJ cut short behind a country code, not one that starts with BR.
  BR: { name: "CNPJ", pattern: /^(?!BR\d{12}$)[A-Z0-9]{2}\.?[A-Z0-9]{3}\.?[A-Z0-9]{3}\/?[A-Z0-9]{4}-?\d{2}$/ },
  MX: { name: "RFC", pattern: /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/ },
  JP: { name: "Corporate Number", pattern: /^\d{13}$/ },
  KR: { name: "사업자등록번호", pattern: /^\d{3}-?\d{2}-?\d{5}$/ },
  SG: { name: "GST Registration", pattern: /^\d{8,9}[A-Z]$|^[ST]\d{2}[A-Z]{2}\d{4}[A-Z]$|^[A-Z]\d{8}[A-Z]$|^MR\d{7}[A-Z0-9]$/ },
};

/** Northern Ireland has its own VAT prefix for trade in goods with the EU, and
 * UK numbers behind it (gov.uk, "VAT and Northern Ireland"). It is a prefix, not
 * a country, so it stays out of the country table. */
export const NORTHERN_IRELAND_VAT: TaxIdFormat = { name: "VAT Number (Northern Ireland)", pattern: /^XI(\d{9}|\d{12}|GD\d{3}|HA\d{3})$/ };

/** These numbers are never written with a country code in front, so adding one could only make a wrong number fit. */
const NO_COUNTRY_PREFIX = new Set(["US", "CA", "AU", "IN", "BR", "MX", "JP", "KR", "SG"]);

/** The number with the VAT prefix a national number leaves out, or null where numbers have no such prefix. */
export function withVatPrefix(countryCode: string, number: string): string | null {
  const prefix = countryCode === "GR" ? "EL" : countryCode === "CH" ? "CHE" : countryCode;
  return NO_COUNTRY_PREFIX.has(countryCode) || number.startsWith(prefix) ? null : prefix + number;
}
