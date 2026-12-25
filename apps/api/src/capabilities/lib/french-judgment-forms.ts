/**
 * What each judgment form in the French legal gazette (BODACC) settles.
 *
 * The gazette publishes events under a fixed list of names (`nature`). A form is
 * read only when its whole name is listed here. Anything else is unclear, so a
 * name that merely contains reassuring words ("... résolution du plan de
 * sauvegarde ...") can never read as good news.
 */

/** Date the forms below were last compared with the gazette. */
export const FRENCH_JUDGMENT_FORMS_AS_OF = "2026-12-23";

export type JudgmentReading =
  /** A proceeding is open, a repayment plan was cancelled, or debts stayed unpaid. */
  | { kind: "distress"; meaning: string }
  | { kind: "plan"; meaning: string }
  | { kind: "debts_paid" }
  /** Paperwork that occurs whatever the outcome. */
  | { kind: "neutral" }
  /** Does not say what was decided, but rules out relying on older good news. */
  | { kind: "unspecified" };

const distress = (meaning: string): JudgmentReading => ({ kind: "distress", meaning });
const LIQUIDATION = distress("court-ordered liquidation");
const RECEIVERSHIP = distress("court-supervised receivership");
const SAFEGUARD = distress("court protection from creditors (safeguard proceedings)");
const CRISIS_EXIT = distress("fast-track insolvency proceedings (traitement de sortie de crise)");
const CANCELLED_PLAN = distress("the cancellation of a court-approved repayment plan");
const SALE = distress("a court-ordered sale of the business in insolvency proceedings");
const DEBTS_UNPAID = distress("a liquidation that closed because the assets did not cover the debts");
const PLAN: JudgmentReading = { kind: "plan", meaning: "a court-approved plan to repay creditors" };
const NEUTRAL: JudgmentReading = { kind: "neutral" };
const UNSPECIFIED: JudgmentReading = { kind: "unspecified" };

/** Older notices arrive with their accents decoded twice ("clÃ´ture"). */
export function repairAccents(value: string): string {
  return value.includes("Ã") ? Buffer.from(value, "latin1").toString("utf8") : value;
}

/** Case, accents, apostrophe style and spacing do not matter; every word does. */
const fold = (value: string): string =>
  repairAccents(value).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();

/** Every form here was seen in the gazette on the date above. */
export const FRENCH_JUDGMENT_FORMS: ReadonlyMap<string, JudgmentReading> = new Map(
  ([
    ["Jugement d'ouverture de liquidation judiciaire", LIQUIDATION],
    ["Jugement d'extension de liquidation judiciaire", LIQUIDATION],
    ["Jugement de reprise de la procédure de liquidation judiciaire", LIQUIDATION],
    ["Jugement de conversion en liquidation judiciaire", LIQUIDATION],
    ["Jugement de conversion en liquidation judiciaire de la procédure de sauvegarde", LIQUIDATION],
    ["Jugement prononçant la résolution du plan de redressement et la liquidation judiciaire", LIQUIDATION],
    ["Jugement prononçant la résolution du plan de sauvegarde et la liquidation judiciaire", LIQUIDATION],
    ["Jugement prononçant la résolution du plan de sauvegarde accélérée et la liquidation judiciaire", LIQUIDATION],
    ["Jugement prononçant la résolution du plan de cession et la liquidation judiciaire", LIQUIDATION],
    ["Jugement prononçant la résolution du plan de traitement de sortie de crise et la liquidation judiciaire", LIQUIDATION],
    ["Jugement mettant fin à la procédure de traitement de sortie de crise et ouvrant une procédure de liquidation judiciaire", LIQUIDATION],
    ["Jugement d'ouverture d'une procédure de redressement judiciaire", RECEIVERSHIP],
    ["Jugement d'extension d'une procédure de redressement judiciaire", RECEIVERSHIP],
    ["Jugement de conversion en redressement judiciaire de la procédure de sauvegarde", RECEIVERSHIP],
    ["Jugement de conversion en redressement judiciaire de la procédure de sauvegarde financière accélérée", RECEIVERSHIP],
    ["Jugement prononçant la résolution du plan de sauvegarde et le redressement judiciaire", RECEIVERSHIP],
    ["Jugement mettant fin à la procédure de traitement de sortie de crise et ouvrant une procédure de redressement judiciaire", RECEIVERSHIP],
    ["Jugement d'ouverture d'une procédure de sauvegarde", SAFEGUARD],
    ["Jugement d'extension d'une procédure de sauvegarde", SAFEGUARD],
    ["Jugement d'ouverture d'une procédure de sauvegarde accélérée", SAFEGUARD],
    ["Jugement d'ouverture d'une procédure de sauvegarde financière accélérée", SAFEGUARD],
    ["Jugement d'ouverture d'une procédure de traitement de sortie de crise", CRISIS_EXIT],
    ["Jugement prononçant la résolution du plan de redressement", CANCELLED_PLAN],
    ["Jugement prononçant la résolution du plan de sauvegarde", CANCELLED_PLAN],
    ["Jugement arrêtant un plan de cession", SALE],
    ["Jugement modifiant le plan de cession", SALE],
    ["Jugement de clôture pour insuffisance d'actif", DEBTS_UNPAID],
    ["Jugement de clôture pour insuffisance d'actif et autorisant la reprise des poursuites individuelles", DEBTS_UNPAID],
    ["Jugement de clôture de la liquidation des biens pour insuffisance d'actif", DEBTS_UNPAID],

    ["Jugement de plan de redressement", PLAN],
    ["Jugement modifiant le plan de redressement", PLAN],
    ["Jugement modifiant le plan de continuation", PLAN],
    ["Jugement arrêtant le plan de sauvegarde", PLAN],
    ["Jugement arrêtant le plan de sauvegarde accélérée", PLAN],
    ["Jugement modifiant le plan de sauvegarde", PLAN],
    ["Jugement de plan de traitement de sortie de crise", PLAN],
    ["Jugement modifiant le plan de traitement de sortie de crise", PLAN],

    // The only form that ends a proceeding with nothing left to check. "Jugement
    // mettant fin à la procédure ..." usually means the same but was also seen on
    // closures that let creditors sue again, so it is not listed.
    ["Jugement de clôture pour extinction du passif", { kind: "debts_paid" }],

    ["Dépôt de l'état des créances", NEUTRAL],
    ["Dépôt de l'état des créances Loi de 1985", NEUTRAL],
    ["Liste des créances nées après le jugement d'ouverture d'une procédure de redressement judiciaire", NEUTRAL],

    ["Liste des créances nées après le jugement d'ouverture d'une procédure de liquidation judiciaire", UNSPECIFIED],
    ["Dépôt de l'état des créances et du projet de répartition", UNSPECIFIED],
    ["Dépôt du projet de répartition", UNSPECIFIED],
    ["Dépôt de l'état de collocation", UNSPECIFIED],
    ["Autre avis de dépôt", UNSPECIFIED],
    ["Autres avis de dépôt", UNSPECIFIED],
    ["Jugement accordant un délai pour déposer la liste des créances", UNSPECIFIED],
    ["Jugement de désignation des organes de la procédure", UNSPECIFIED],
    ["Jugement modifiant la date de cessation des paiements", UNSPECIFIED],
    ["Jugement autorisant la reprise des poursuites individuelles des créanciers", UNSPECIFIED],
    ["Jugement d'interdiction de gérer", UNSPECIFIED],
    ["Jugement d'interdiction de gérer Loi de 1985", UNSPECIFIED],
    ["Jugement de faillite personnelle", UNSPECIFIED],
    ["Jugement de faillite personnelle Loi de 1985", UNSPECIFIED],
    ["Autre jugement et ordonnance", UNSPECIFIED],
    ["Autres jugements et ordonnances", UNSPECIFIED],
    ["Autre jugement d'ouverture", UNSPECIFIED],
    ["Autre jugement prononçant", UNSPECIFIED],
  ] as Array<[string, JudgmentReading]>).map(([form, reading]) => [fold(form), reading]),
);

/** undefined: the form is not listed, so the notice does not settle anything. */
export const readFrenchJudgment = (nature: string): JudgmentReading | undefined => FRENCH_JUDGMENT_FORMS.get(fold(nature));
