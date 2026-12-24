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

// Which characters the BBAN takes, in the registry's own notation: 8n is eight
// digits, 4a four capital letters, 12c twelve letters or digits. An IBAN that
// breaks it can pass the length and check-digit tests, but no bank issues it.
//
// Same two copies as the bank codes above (schwifty "bban_spec", python-stdnum
// iban.dat), same date. They agree on 88 of the 89 countries. For Brazil they
// differ on the last two characters only, so those two take either kind.
export const IBAN_BBAN_FORMATS: Readonly<Record<string, string>> = {
  AD: "8n12c", AE: "19n", AL: "8n16c", AT: "16n", AZ: "4a20c", BA: "16n",
  BE: "12n", BG: "4a6n8c", BH: "4a14c", BI: "23n", BR: "23n2c", BY: "4c4n16c",
  CH: "5n12c", CR: "18n", CY: "8n16c", CZ: "20n", DE: "18n", DJ: "23n",
  DK: "14n", DO: "4c20n", EE: "16n", EG: "25n", ES: "20n", FI: "14n",
  FK: "2a12n", FO: "14n", FR: "10n11c2n", GB: "4a14n", GE: "2a16n", GI: "4a15c",
  GL: "14n", GR: "7n16c", GT: "24c", HN: "4a20n", HR: "17n", HU: "24n",
  IE: "4a14n", IL: "19n", IQ: "4a15n", IS: "22n", IT: "1a10n12c", JO: "4a4n18c",
  KW: "4a22c", KZ: "3n13c", LB: "4n20c", LC: "4a24c", LI: "5n12c", LT: "16n",
  LU: "3n13c", LV: "4a13c", LY: "21n", MC: "10n11c2n", MD: "20c", ME: "18n",
  MK: "3n10c2n", MN: "16n", MR: "23n", MT: "4a5n18c", MU: "4a19n3a", NI: "4a20n",
  NL: "4a10n", NO: "11n", OM: "3n16c", PK: "4a16c", PL: "24n", PS: "4a21c",
  PT: "21n", QA: "4a21c", RO: "4a16c", RS: "18n", RU: "14n15c", SA: "2n18c",
  SC: "4a20n3a", SD: "14n", SE: "20n", SI: "15n", SK: "20n", SM: "1a10n12c",
  SO: "19n", ST: "21n", SV: "4a20n", TL: "19n", TN: "20n", TR: "6n16c",
  UA: "6n19c", VA: "18n", VG: "4a16n", XK: "16n", YE: "4a4n18c",
};

/** Whether the BBAN has digits and letters where the country's registry format wants them. True for a country outside the registry. */
export function bbanMatchesFormat(countryCode: string, bban: string): boolean {
  if (!Object.hasOwn(IBAN_BBAN_FORMATS, countryCode)) return true;
  const classes: Record<string, string> = { n: "[0-9]", a: "[A-Z]", c: "[A-Z0-9]" };
  const pattern = IBAN_BBAN_FORMATS[countryCode].replace(/(\d+)([nac])/g, (_, count, kind) => `${classes[kind]}{${count}}`);
  return new RegExp(`^${pattern}$`).test(bban);
}

/** The error both IBAN tools give for a letter or digit in the wrong place. */
export const BBAN_FORMAT_ERROR = "Invalid account format for this country: a letter stands where the IBAN registry has a digit, or the reverse.";

/** The national bank code in a BBAN, or null when its length is not confirmed for that country. */
export function ibanBankCode(countryCode: string, bban: string): string | null {
  const position = Object.hasOwn(IBAN_BANK_CODE_POSITIONS, countryCode) ? IBAN_BANK_CODE_POSITIONS[countryCode] : null;
  if (!position) return null;
  const [start, length] = position;
  const code = bban.slice(start, start + length);
  return code.length === length ? code : null;
}
