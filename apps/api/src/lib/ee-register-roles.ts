/**
 * Role codes in the Estonian register's open file of persons on the registry
 * card (`kaardile_kantud_isikud`), and which of them represent the company.
 *
 * The file mixes people who represent a company with contact persons, limited
 * partners, keepers of the share register and others. Only a code listed in
 * REPRESENTING_ROLES is returned as a legal representative; the reason stands
 * beside it. A code in neither list is not returned, and is logged once.
 *
 * The codes and Estonian labels are those in the file of December 2026. RIK
 * publishes no definition of each code that we found, so the choice rests on
 * the label and, where a section is cited, on the acts as read at
 * riigiteataja.ee on 2026-12-25:
 *   ÄS    Commercial Code (Äriseadustik)
 *   ÄRS   Commercial Register Act (Äriregistri seadus)
 *   PankrS Bankruptcy Act (Pankrotiseadus)
 *   KrtS  Apartment Ownership and Apartment Associations Act
 *   IFS   Investment Funds Act (Investeerimisfondide seadus)
 *
 * The file also carries each company's rules on acting alone or jointly
 * (`esindusoiguse_normaalregulatsioonid`, `esindusoiguse_eritingimused`). We do
 * not store or return them, and the answer says so.
 */
import { logWarn } from "./log.js";

export const EE_ROLE_CODES_AS_OF = "2026-12-25";

const REPRESENTING_ROLES: Record<string, { group: string; why: string }> = {
  JUHL: { group: "management_board", why: "juhatuse liige: the management board represents the company" },
  JUHE: { group: "management_board", why: "juhatuse esimees: chair of the management board" },
  JUHA: { group: "management_board", why: "juhatuse ainuliige: only member of the management board" },
  JUHJ: { group: "management_board", why: "juhatuse liige (juhataja): member of the management board" },
  PROK: { group: "procuration", why: "prokurist: may represent in all transactions of the business, ÄS § 16 (1); entered on the card, ÄRS § 13 p 2" },
  LIKV: { group: "liquidation", why: "likvideerija: acts for the company in place of the board during liquidation" },
  LIKVJ: { group: "liquidation", why: "juhatuse liikmest likvideerija: board member acting as liquidator" },
  AJPH: { group: "liquidation", why: "interim trustee acting as liquidator: winds the company up when bankruptcy abates, PankrS § 29 (8)" },
  PANKR: { group: "bankruptcy", why: "pankrotihaldur: administers and disposes of the assets and appears in court in the debtor's place, PankrS § 35 (1) p 2, § 54¹ (3)" },
  TOSAN: { group: "partnership", why: "täisosanik: a general partner represents the partnership unless its agreement says otherwise" },
  EUSOS: { group: "partnership", why: "limited partner authorised to represent: the exception in ÄS § 131 (1)" },
  EUSOS2: { group: "partnership", why: "as EUSOS" },
  FIE: { group: "sole_proprietor", why: "füüsilisest isikust ettevõtja: the person is the undertaking, ÄRS § 21" },
  ETTEV: { group: "sole_proprietor", why: "ettevõtja: as FIE" },
  VFILJ: { group: "branch_management", why: "filiaali juhataja: directs and represents the branch, ÄS § 385 (2)" },
  SJESI: { group: "foreign_company", why: "legal representative of the foreign company behind a branch, ÄRS § 20 p 11" },
  VALIT: { group: "association_management", why: "valitseja: manages and represents an apartment association in place of a board, KrtS § 26 (1)" },
  HNKL: { group: "administrative_council", why: "haldusnõukogu liige: the file's own rule for these companies lets each member represent the company" },
  ASES: { group: "authorised_representative", why: "asutuse esindusõiguslik isik: by its label, the person entitled to represent the institution" },
  ESIS: { group: "authorised_representative", why: "esindama õigustatud isik: person entitled to represent who is not a partner, ÄRS § 15 p 3" },
  ESIS2: { group: "authorised_representative", why: "as ESIS" },
};

/** Known codes that do not, or not as far as the file shows, represent the company. */
const OTHER_ROLES: Record<string, string> = {
  KISIK: "contact person",
  MDKPI: "may receive procedural documents, no more",
  ORP: "keeper of the register of shares (osad)",
  ARP: "keeper of the share register (aktsiaraamat)",
  DOKH: "dokumentide hoidja: keeper of the company's documents",
  UOSAN: "limited partner: no right to represent, ÄS § 131 (1)",
  KOAS: "higher authority of an institution: supervises it; the institution's own representative is ASES",
  FV: "fund manager: represents a fund only as far as the management contract gives it, IFS § 20 (2), which the file does not show",
  AJUTPH: "interim trustee before any bankruptcy: examines the debtor's assets and business, PankrS § 22 (2), and does not take its place",
  JPNKR: "trustee in a supervisory role: supervises how a compromise is performed, PankrS § 189",
  YHL: "member of a cooperative",
  YHLLV: "member of a cooperative",
  RKL: "member of an audit committee",
  OSAN: "shareholder",
  ASUTAJA: "founder",
  FOOMETS: "founder",
};

/** The role group of a role that represents the company, or null for any other role. */
export function representingRoleGroup(roleCode: string): string | null {
  return Object.hasOwn(REPRESENTING_ROLES, roleCode) ? REPRESENTING_ROLES[roleCode].group : null;
}

const noted = new Set<string>();

/** Logs a role code we have not classified, once per code and process. */
export function noteUnknownEeRole(roleCode: string, roleText: string): void {
  if (Object.hasOwn(REPRESENTING_ROLES, roleCode) || Object.hasOwn(OTHER_ROLES, roleCode) || noted.has(roleCode)) return;
  noted.add(roleCode);
  logWarn(
    "ee-register-unknown-role",
    "unknown role code in the Estonian register file; not returned as a legal representative",
    { role_code: roleCode, role_text: roleText },
  );
}
