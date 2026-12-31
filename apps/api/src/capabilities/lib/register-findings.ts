import { readFrenchJudgment, repairAccents, type JudgmentReading } from "./french-judgment-forms.js";

/**
 * Two readings the risk narrative needs before it may count a register check as
 * passed:
 *  - a register answer that says its source does not settle the legal status;
 *  - French insolvency notices (BODACC), which list events, not a status.
 *
 * Neither is a yes or no field, so without this a company in liquidation, or one
 * whose legal status nobody checked, reads as a plain pass.
 */

export interface RegisterFinding {
  severity: "low" | "medium" | "high";
  finding: string;
  recommendation: string;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * `status: "unknown"` with a `status_reason` means the source could not say
 * whether the company is active. That is a gap, not a pass and not a finding
 * that the company does not exist.
 */
export function legalStatusNotChecked(checkName: string, result: any): RegisterFinding | null {
  const reason = result?.status === "unknown" ? text(result.status_reason) : null;
  if (!reason) return null;
  const endDate = text(result.reporting_end_notice_date);
  if (endDate) {
    const form = text(result.reporting_end_notice_form);
    return {
      severity: "medium",
      finding: `Legal status not checked: ${reason} The company filed a notice to end its SEC reporting${form ? ` (Form ${form})` : ""} on ${endDate}, which can follow a takeover, a bankruptcy or a choice to leave the stock market.`,
      recommendation: "Confirm with the company's state register that it still exists, and find out why it ended its SEC reporting.",
    };
  }
  const recommendation = "Confirm the company's legal status in the official company register before relying on it.";
  // The register does show an entry, one that could be a proceeding.
  if (text(result.legal_situation)) return { severity: "high", finding: `Legal status not settled: ${reason}`, recommendation };
  // SEC data never gives a legal status; a register that normally does and did not this time weighs more.
  return { severity: checkName === "us-company-data" ? "low" : "medium", finding: `Legal status not checked: ${reason}`, recommendation };
}

interface Notice {
  date: string | null;
  nature: string;
  type: string | null;
  /** The gazette withdrew the notice. 126 of its 2,300 withdrawals still call their judgment "initial". */
  withdrawn: boolean;
  /** Filed as "debts paid", but its own text says the assets fell short. */
  contradicted: boolean;
}

/**
 * Some notices filed under "clôture pour extinction du passif" say "pour
 * insuffisance d'actif" in their text. A correction may also name the wrong
 * closing it replaces ("extinction du passif en lieu et place d'une clôture pour
 * insuffisance d'actif"); that one does say the debts were paid.
 */
function saysAssetsFellShort(judgmentText: string): boolean {
  const replaced = judgmentText.replace(/(?:en lieu et place|au lieu) d(?:e |['’]une )[^.;,]{0,40}insuff?isance/gi, "");
  return /insuff?isance/i.test(/extinction/i.test(replaced) ? replaced : judgmentText);
}

/** `kind` is the gazette's own label: "Avis initial", "Avis rectificatif" or "Avis d’annulation". */
const notice = (date: unknown, kind: unknown, judgment: any): Notice => ({
  date: text(date),
  nature: repairAccents(text(judgment?.nature) ?? ""),
  type: text(judgment?.type),
  withdrawn: judgment?.type === "annule" || /annulation/i.test(text(kind) ?? ""),
  contradicted: saysAssetsFellShort(repairAccents(text(judgment?.complementJugement) ?? "")),
});

/** What the notice settles; undefined when its name or its text leaves that open. */
function read(n: Notice): JudgmentReading | undefined {
  const reading = readFrenchJudgment(n.nature);
  return reading?.kind === "debts_paid" && n.contradicted ? undefined : reading;
}

/** Newest first. null when the answer does not carry the notices at all. */
function frenchNotices(checkName: string, result: any): Notice[] | null {
  if (checkName === "french-insolvency-check") {
    if (!Array.isArray(result?.insolvency_notices)) return null;
    return result.insolvency_notices.map((n: any) => notice(n?.publication_date, n?.notice_type, n?.judgment));
  }
  if (typeof result?.has_insolvency_filing !== "boolean") return null;
  const newest = result.most_recent_insolvency;
  const listed = (Array.isArray(result.announcements) ? result.announcements : []).filter((a: any) => a?.family === "collective");
  return [
    ...(newest ? [notice(newest.date, newest.notice_type, { nature: newest.judgment_nature, type: newest.judgment_type, complementJugement: newest.summary })] : []),
    ...listed.map((a: any) => notice(a.date, a.notice_type, a.judgment)),
  ];
}

const REVIEW = "Read the notice at bodacc.fr and confirm the company's position before proceeding.";

/**
 * What the newest deciding BODACC notice says. null, a clean pass, only when the
 * gazette was read and either holds no insolvency notice or closed the
 * proceeding with the debts paid. See french-judgment-forms.ts for the forms.
 */
export function frenchInsolvencyFinding(checkName: string, result: any): RegisterFinding | null {
  if (checkName !== "french-insolvency-check" && checkName !== "fr-bodacc-lookup") return null;
  const notices = frenchNotices(checkName, result);
  if (!notices) {
    return {
      severity: "medium",
      finding: "Insolvency not checked: the answer does not hold the notices of the French legal gazette (BODACC).",
      recommendation: "Repeat the check, or search the company at bodacc.fr.",
    };
  }
  if (notices.length === 0) return result.has_insolvency_filing === true ? unclear(null) : null;
  if (checkName === "french-insolvency-check" && !text(result?.query?.siren)) {
    return {
      severity: "medium",
      finding: "The French legal gazette (BODACC) lists insolvency notices for this company name. They were found by name, so they may concern another company.",
      recommendation: "Repeat the check with the company's nine-digit SIREN number.",
    };
  }

  // The first notice that leaves the outcome open: good news older than it does not count.
  let open: Notice | null = null;
  for (const [i, n] of notices.entries()) {
    const reading = read(n);
    if (reading?.kind === "neutral") continue;
    if (reading?.kind === "unspecified") {
      open ??= n;
      continue;
    }
    if (!reading || n.withdrawn) return unclear(n);
    if (reading.kind === "distress") return found("high", reading.meaning, n);
    // From here on the reading is reassuring, so it must be beyond doubt: a
    // notice that stands, with nothing else undecided or worse on or after its date.
    if (open || n.type !== "initial") return unclear(open ?? n);
    for (const other of notices.slice(i + 1).filter((o) => o.date === n.date)) {
      const sameDay = read(other);
      if (sameDay?.kind === "distress" && !other.withdrawn) return found("high", sameDay.meaning, other);
      if (sameDay?.kind !== "neutral" && sameDay?.kind !== reading.kind) return unclear(other);
    }
    return reading.kind === "plan" ? found("medium", reading.meaning, n) : null;
  }
  return unclear(open ?? notices[0]);
}

const cited = (n: Notice): string => `${n.nature ? `"${n.nature}"` : "an insolvency notice"}${n.date ? `, published ${n.date}` : ""}`;

function found(severity: "medium" | "high", meaning: string, n: Notice): RegisterFinding {
  return {
    severity,
    finding: `The latest deciding notice in the French legal gazette (BODACC) reports ${meaning} for this company: ${cited(n)}.`,
    recommendation: REVIEW,
  };
}

function unclear(n: Notice | null): RegisterFinding {
  return {
    severity: "medium",
    finding: `The French legal gazette (BODACC) lists insolvency notices for this company, and the latest does not settle whether a proceeding is still open${n ? `: ${cited(n)}` : ""}.`,
    recommendation: REVIEW,
  };
}
