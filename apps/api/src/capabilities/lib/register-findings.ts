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
  /** Family and nature together: the appeal and annulment wording can sit in either. */
  label: string;
  annulled: boolean;
}

function notice(date: unknown, judgment: any): Notice {
  const nature = text(judgment?.nature) ?? "";
  return { date: text(date), nature, label: `${text(judgment?.famille) ?? ""} ${nature}`, annulled: judgment?.type === "annule" };
}

/** Newest first. */
function frenchNotices(checkName: string, result: any): Notice[] {
  if (checkName === "french-insolvency-check") {
    return (Array.isArray(result?.insolvency_notices) ? result.insolvency_notices : []).map((n: any) => notice(n?.publication_date, n?.judgment));
  }
  const newest = result?.most_recent_insolvency;
  const listed = (Array.isArray(result?.announcements) ? result.announcements : []).filter((a: any) => a?.family === "collective");
  return [
    ...(newest ? [notice(newest.date, { nature: newest.judgment_nature, type: newest.judgment_type })] : []),
    ...listed.map((a: any) => notice(a.date, a.judgment)),
  ];
}

const UNCLEAR = /rétractation|cour d'appel|annul/i;
// Steps inside a proceeding: they neither open nor end it.
const STEP = /^(?:dépôt|liste des créances|autre )|interdiction de gérer|faillite personnelle|désignation des organes/i;
const ENDED = /extinction du passif|mettant fin/i;
const REVIEW = "Read the notice at bodacc.fr and confirm the company's position before proceeding.";

/** French notices use the typographic apostrophe in places. */
const plain = (value: string): string => value.replace(/’/g, "'").trim();

/**
 * What the newest deciding BODACC notice says. null when there is no notice, or
 * when the newest deciding one ends the proceeding with the debts paid.
 */
export function frenchInsolvencyFinding(checkName: string, result: any): RegisterFinding | null {
  if (checkName !== "french-insolvency-check" && checkName !== "fr-bodacc-lookup") return null;
  const notices = frenchNotices(checkName, result);
  if (notices.length === 0) {
    return result?.has_insolvency_filing === true ? unclear(null) : null;
  }
  if (checkName === "french-insolvency-check" && !text(result?.query?.siren)) {
    return {
      severity: "medium",
      finding: "The French legal gazette (BODACC) lists insolvency notices for this company name. They were found by name, so they may concern another company.",
      recommendation: "Repeat the check with the company's nine-digit SIREN number.",
    };
  }

  for (const n of notices) {
    const label = plain(n.label);
    if (n.annulled || UNCLEAR.test(label)) return unclear(n);
    const nature = plain(n.nature);
    if (STEP.test(nature)) continue;
    if (ENDED.test(nature)) return null;
    if (/insuffisance d'actif/i.test(nature)) return found("high", "a liquidation that closed because the assets did not cover the debts", n);
    if (/plan de cession/i.test(nature)) return found("high", "a court-ordered sale of the business in insolvency proceedings", n);
    if (/liquidation judiciaire/i.test(nature)) return found("high", "court-ordered liquidation", n);
    if (/plan de (?:redressement|sauvegarde)/i.test(nature)) return found("medium", "a court-approved plan to repay creditors", n);
    if (/redressement judiciaire/i.test(nature)) return found("high", "court-supervised receivership", n);
    if (/sauvegarde/i.test(nature)) return found("high", "court protection from creditors (safeguard proceedings)", n);
    return unclear(n);
  }
  return unclear(notices[0]);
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
