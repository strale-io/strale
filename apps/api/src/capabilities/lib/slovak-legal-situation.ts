/**
 * What the Slovak Register of Legal Persons (RPO) says about bankruptcy,
 * liquidation and dissolution, and what that means for `status`.
 *
 * A company in bankruptcy or liquidation keeps an open address, legal form and
 * identifier until it is deleted, so those dates alone read "active". RPO sends
 * the legal status separately, in `legalStatuses`, with a code from the
 * official code list. The register's restructuring entries were found only as
 * text in `otherLegalFacts`; text is used where its labels are unambiguous and
 * otherwise gives "unknown", never "active".
 *
 * Status words are the ones the Finnish, Greek and Belgian tools use.
 */

/** Date the code list and the text labels were last compared with their source. */
export const SLOVAK_LEGAL_STATUS_AS_OF = "2026-12-23";

/** Where the code list is published (Slovak state metadata system). */
export const SLOVAK_LEGAL_STATUS_SOURCE =
  "https://metais.slovensko.sk/api/codelist-repo/codelists/codelistheaders/CL010108/codelistitems?language=sk&pageNumber=1&perPage=200";

type Meaning = "normal" | "bankrupt" | "liquidation" | "restructuring" | "dissolved" | "unknown";

/**
 * Code list CL010108 "legal-status-type", all 20 codes. Administration,
 * suspension, interruption, deletion by mistake and inheritance proceedings do
 * not settle whether the company trades, so they read "unknown".
 */
export const SLOVAK_LEGAL_STATUS_CODES: ReadonlyMap<string, Meaning> = new Map<string, Meaning>([
  ["1", "normal"], // Bez záznamu (no record)
  ["2", "liquidation"], // V likvidácii
  ["3", "bankrupt"], // V konkurze
  ["4", "restructuring"], // V reštrukturalizácii
  ["5", "restructuring"], // Vo vyrovnaní (settlement with creditors)
  ["6", "unknown"], // V nútenej správe (compulsory administration)
  ["7", "unknown"], // Pozastavený výkon činnosti (activity suspended)
  ["8", "unknown"], // Prerušený výkon činnosti (activity interrupted)
  ["9", "dissolved"], // court decided the company is invalid
  ["10", "dissolved"], // decision of the shareholders or a company body
  ["11", "dissolved"], // the period it was founded for ended
  ["12", "dissolved"], // merger
  ["13", "dissolved"], // amalgamation
  ["14", "dissolved"], // division
  ["15", "dissolved"], // bankruptcy petition refused or bankruptcy ended
  ["16", "dissolved"], // Iný dôvod zrušenia spoločnosti (another reason)
  ["17", "dissolved"], // Zaniknutá spoločnosť (ceased to exist)
  ["18", "dissolved"], // authorisation expired
  ["19", "unknown"], // record deleted because of a technical error
  ["20", "unknown"], // V konaní o prejednaní dedičstva (inheritance proceedings)
]);

const CEASED_CODE = "17";
const PRECEDENCE: readonly Meaning[] = ["bankrupt", "liquidation", "restructuring", "dissolved", "unknown"];

interface Dated {
  validFrom?: string;
  validTo?: string;
}
export type RpoLegalStatus = Dated & { value?: { value?: string; code?: string } };
export type RpoLegalFact = Dated & { value?: string };

export interface SlovakLegalSituation {
  status: "active" | "inactive" | Exclude<Meaning, "normal">;
  /** The register's own label, or null. */
  term: string | null;
  code: string | null;
  since: string | null;
  /** Set only when `status` is "unknown". */
  reason: string | null;
}

const ENDED = /(?:Skončenie|Ukončenie|Zrušenie|Zastavenie) [^:]{3,40} - dátum:/;
const PERMITTED = /Povolenie konania - dátum: (\d{1,2})\.(\d{1,2})\.(\d{4})/;
const FACT_HEADING = /^\s*(Konkurz|Likvidácia|Reštrukturalizačné konanie|Vyrovnacie konanie):/;
/** Also inside quotes or brackets, as in „v konkurze“. */
const NAME_SAYS_SO = /(?:^|[\s\p{P}])v\s+(?:konkurze|likvidácii|reštrukturalizácii)(?=[\s\p{P}]|$)/iu;

/**
 * @param registrationOpen the current address, legal form and identifier have
 *   no end date and the register gives no termination date.
 */
export function slovakLegalSituation(args: {
  registrationOpen: boolean;
  companyName: string | null;
  legalStatuses: RpoLegalStatus[] | undefined;
  otherLegalFacts: RpoLegalFact[] | undefined;
}): SlovakLegalSituation {
  const open = (args.legalStatuses ?? [])
    .filter((entry) => !entry.validTo)
    .map((entry) => {
      const code = entry.value?.code?.trim() || null;
      return {
        code,
        term: entry.value?.value?.trim() || null,
        since: entry.validFrom ?? null,
        meaning: (code && SLOVAK_LEGAL_STATUS_CODES.get(code)) || ("unknown" as Meaning),
      };
    });
  const deciding =
    open.find((e) => e.code === CEASED_CODE) ??
    PRECEDENCE.flatMap((meaning) => open.filter((e) => e.meaning === meaning))[0];
  const found = { term: deciding?.term ?? null, code: deciding?.code ?? null, since: deciding?.since ?? null };

  // A closed registration stays "inactive"; the reason for it is in the term.
  if (!args.registrationOpen) return { status: "inactive", ...found, reason: null };

  if (deciding && deciding.meaning !== "unknown" && deciding.meaning !== "normal") {
    return { status: deciding.meaning, ...found, reason: null };
  }

  const facts = (args.otherLegalFacts ?? []).filter((f) => !f.validTo && !ENDED.test(f.value ?? ""));
  let unsettledFact: string | null = null;
  for (const fact of facts) {
    const heading = FACT_HEADING.exec(fact.value ?? "")?.[1];
    if (!heading) continue;
    const permitted = heading === "Reštrukturalizačné konanie" ? PERMITTED.exec(fact.value ?? "") : null;
    if (permitted) {
      const [, day, month, year] = permitted;
      const since = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
      return { status: "restructuring", term: heading, code: null, since, reason: null };
    }
    unsettledFact ??= heading;
  }

  if (deciding) {
    return {
      status: "unknown",
      ...found,
      reason: `The Slovak register gives the legal status "${deciding.term ?? "without a label"}" (code ${deciding.code ?? "missing"}), which does not settle whether the company is operating.`,
    };
  }
  if (unsettledFact || NAME_SAYS_SO.test(args.companyName ?? "")) {
    return {
      status: "unknown",
      term: unsettledFact,
      code: null,
      since: null,
      reason:
        "The Slovak register has a bankruptcy, liquidation or restructuring entry for this company but no matching legal status, so it does not settle whether the proceeding is still open.",
    };
  }
  return { status: "active", term: open[0]?.term ?? null, code: open[0]?.code ?? null, since: open[0]?.since ?? null, reason: null };
}
