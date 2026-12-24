// IBAN length and bank-code position per country: the one source for
// iban-validate and iban-to-bank.
//
// Authority: the SWIFT IBAN Registry, published by SWIFT as the ISO 13616
// registration authority (swift.com/standards/data-standards/iban); the
// newest edition it lists is Release 103, September 2026. swift.com refused
// automated reads with HTTP 403 on 2026-11-06, so the table was checked on
// that date against two machine-readable copies generated from the registry
// text file, which agree on all 89 countries:
//   - schwifty 2026.10.1 (PyPI, 2026-10-25), iban_registry/generated.json,
//     "updated the IBAN registry to the latest SWIFT release";
//   - python-stdnum stdnum/iban.dat, "generated from iban-registry-v101.txt
//     downloaded from https://www.swift.com/node/11971".
// The Wikipedia IBAN article's table (citing Release 99, December 2024)
// carries the same 89 lengths.
//
// Territories the registry lists under a parent country (for example GF,
// GP, RE under FR; IM, JE, GG under GB; AX under FI) use the parent's prefix
// and are not separate entries here.
//
// Update on every IBAN Registry release (several a year) and move this date.
export const IBAN_REGISTRY_AS_OF = "2026-11-06";

export const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22,
  BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18,
  FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HN: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26,
  IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20,
  LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20,
  MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24,
  PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24,
  SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25,
  SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
  YE: 30,
};

// Where the national bank code sits inside the BBAN (the IBAN after its first
// four characters): [start, length]. The one source for iban-validate and
// iban-to-bank.
//
// Checked on the date below against the registry copy in schwifty 2026.11.4
// (iban_registry/generated.json, "positions"), with each country's BBAN
// structure in python-stdnum 2.2 (stdnum/iban.dat, from the registry text
// file) and the format strings in the Wikipedia IBAN article as cross-checks.
//
// Slovenia and Kosovo are left out on purpose: the copies disagree on the
// length (SI 5 or 2, XK 2 or 4), so ibanBankCode returns null for them instead
// of a code that may be cut short. Finland keeps the registry's 3, although
// Finnish banks' own identifiers run from 1 to 4 digits.
export const IBAN_BANK_CODES_AS_OF = "2026-12-24";

export const IBAN_BANK_CODE_POSITIONS: Readonly<Record<string, readonly [start: number, length: number]>> = {
  AD: [0, 4], AE: [0, 3], AL: [0, 3], AT: [0, 5], AZ: [0, 4], BA: [0, 3],
  BE: [0, 3], BG: [0, 4], BH: [0, 4], BI: [0, 5], BR: [0, 8], BY: [0, 4],
  CH: [0, 5], CR: [0, 4], CY: [0, 3], CZ: [0, 4], DE: [0, 8], DJ: [0, 5],
  DK: [0, 4], DO: [0, 4], EE: [0, 2], EG: [0, 4], ES: [0, 4], FI: [0, 3],
  FK: [0, 2], FO: [0, 4], FR: [0, 5], GB: [0, 4], GE: [0, 2], GI: [0, 4],
  GL: [0, 4], GR: [0, 3], GT: [0, 4], HN: [0, 4], HR: [0, 7], HU: [0, 3],
  IE: [0, 4], IL: [0, 3], IQ: [0, 4], IS: [0, 2], IT: [1, 5], JO: [0, 4],
  KW: [0, 4], KZ: [0, 3], LB: [0, 4], LC: [0, 4], LI: [0, 5], LT: [0, 5],
  LU: [0, 3], LV: [0, 4], LY: [0, 3], MC: [0, 5], MD: [0, 2], ME: [0, 3],
  MK: [0, 3], MN: [0, 4], MR: [0, 5], MT: [0, 4], MU: [0, 6], NI: [0, 4],
  NL: [0, 4], NO: [0, 4], OM: [0, 3], PK: [0, 4], PL: [0, 8], PS: [0, 4],
  PT: [0, 4], QA: [0, 4], RO: [0, 4], RS: [0, 3], RU: [0, 9], SA: [0, 2],
  SC: [0, 6], SD: [0, 2], SE: [0, 3], SK: [0, 4], SM: [1, 5], SO: [0, 4],
  ST: [0, 4], SV: [0, 4], TL: [0, 3], TN: [0, 2], TR: [0, 5], UA: [0, 6],
  VA: [0, 3], VG: [0, 4], YE: [0, 4],
};

/** The national bank code in a BBAN, or null when its length is not confirmed for that country. */
export function ibanBankCode(countryCode: string, bban: string): string | null {
  const position = Object.hasOwn(IBAN_BANK_CODE_POSITIONS, countryCode) ? IBAN_BANK_CODE_POSITIONS[countryCode] : null;
  if (!position) return null;
  const [start, length] = position;
  const code = bban.slice(start, start + length);
  return code.length === length ? code : null;
}
