/**
 * What each French gazette judgment means for a company check.
 *
 * LIVE holds every distinct judgment name in 145,949 BODACC insolvency notices
 * read on 2026-12-23 (all since January 2025, plus the older ones left after
 * excluding the common names). A reassuring reading is allowed for the names in
 * PLAN and PAID only.
 */
import { describe, expect, it } from "vitest";
import { FRENCH_JUDGMENT_FORMS, readFrenchJudgment } from "./french-judgment-forms.js";
import { frenchInsolvencyFinding } from "./register-findings.js";

const HIGH: Array<[nature: string, meaning: RegExp]> = [
  ["Jugement d'ouverture de liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement d'extension de liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement de reprise de la procédure de liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement de conversion en liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement de conversion en liquidation judiciaire de la procédure de sauvegarde", /court-ordered liquidation/],
  ["Jugement prononçant la résolution du plan de redressement et la liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement prononçant la résolution du plan de sauvegarde et la liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement prononçant la résolution du plan de sauvegarde accélérée et la liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement prononçant la résolution du plan de cession et la liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement prononçant la résolution du plan de traitement de sortie de crise et la liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement mettant fin à la procédure de traitement de sortie de crise et ouvrant une procédure de liquidation judiciaire", /court-ordered liquidation/],
  ["Jugement d'ouverture d'une procédure de redressement judiciaire", /receivership/],
  ["Jugement d'extension d'une procédure de redressement judiciaire", /receivership/],
  ["Jugement de conversion en redressement judiciaire de la procédure de sauvegarde", /receivership/],
  ["Jugement de conversion en redressement judiciaire de la procédure de sauvegarde financière accélérée", /receivership/],
  ["Jugement prononçant la résolution du plan de sauvegarde et le redressement judiciaire", /receivership/],
  ["Jugement mettant fin à la procédure de traitement de sortie de crise et ouvrant une procédure de redressement judiciaire", /receivership/],
  ["Jugement d'ouverture d'une procédure de sauvegarde", /safeguard/],
  ["Jugement d'extension d'une procédure de sauvegarde", /safeguard/],
  ["Jugement d'ouverture d'une procédure de sauvegarde accélérée", /safeguard/],
  ["Jugement d'ouverture d'une procédure de sauvegarde financière accélérée", /safeguard/],
  ["Jugement d'ouverture d'une procédure de traitement de sortie de crise", /fast-track insolvency/],
  ["Jugement prononçant la résolution du plan de redressement", /cancellation of a court-approved repayment plan/],
  ["Jugement prononçant la résolution du plan de sauvegarde", /cancellation of a court-approved repayment plan/],
  ["Jugement arrêtant un plan de cession", /sale of the business/],
  ["Jugement modifiant le plan de cession", /sale of the business/],
  ["Jugement de clôture pour insuffisance d'actif", /did not cover the debts/],
  ["Jugement de clôture pour insuffisance d'actif et autorisant la reprise des poursuites individuelles", /did not cover the debts/],
  ["Jugement de clôture de la liquidation des biens pour insuffisance d'actif", /did not cover the debts/],
];
const PLAN = [
  "Jugement de plan de redressement",
  "Jugement modifiant le plan de redressement",
  "Jugement modifiant le plan de continuation",
  "Jugement arrêtant le plan de sauvegarde",
  "Jugement arrêtant le plan de sauvegarde accélérée",
  "Jugement modifiant le plan de sauvegarde",
  "Jugement de plan de traitement de sortie de crise",
  "Jugement modifiant le plan de traitement de sortie de crise",
];
const PAID = ["Jugement de clôture pour extinction du passif"];
const NEUTRAL = [
  "Dépôt de l'état des créances",
  "Dépôt de l'état des créances Loi de 1985",
  "Liste des créances nées après le jugement d'ouverture d'une procédure de redressement judiciaire",
];
/** Unclear when newest; an older opening still counts, older good news does not. */
const UNSPECIFIED = [
  "Liste des créances nées après le jugement d'ouverture d'une procédure de liquidation judiciaire",
  "Dépôt de l'état des créances et du projet de répartition",
  "Dépôt du projet de répartition",
  "Dépôt de l'état de collocation",
  "Autre avis de dépôt",
  "Autres avis de dépôt",
  "Jugement accordant un délai pour déposer la liste des créances",
  "Jugement de désignation des organes de la procédure",
  "Jugement modifiant la date de cessation des paiements",
  "Jugement autorisant la reprise des poursuites individuelles des créanciers",
  "Jugement d'interdiction de gérer",
  "Jugement d'interdiction de gérer Loi de 1985",
  "Jugement de faillite personnelle",
  "Jugement de faillite personnelle Loi de 1985",
  "Autre jugement et ordonnance",
  "Autres jugements et ordonnances",
  "Autre jugement d'ouverture",
  "Autre jugement prononçant",
];
/** Not listed in the code on purpose: they may undo or end what older notices say. */
const UNLISTED = [
  "Jugement mettant fin à la procédure de redressement judiciaire",
  "Jugement mettant fin à la procédure de sauvegarde",
  "Jugement mettant fin à la procédure de sauvegarde accélérée",
  "Jugement mettant fin à la procédure de sauvegarde financière accélérée",
  "Jugement mettant fin à la procédure de traitement de sortie de crise",
  "Jugement de clôture de la procédure de sauvegarde",
  "Autre jugement de clôture",
  "Clôture de la procédure à défaut d'arrêté du plan dans le délai",
  "Autre jugement de liquidation des biens",
  "Arrêt de la cour d'appel infirmant une décision soumise à publicité",
  "Autre arrêt de la Cour d'Appel",
  "Arrêts divers",
  "Rétractation de jugement d'ouverture sur tierce opposition",
  "Rétractation de prononcé de liquidation judiciaire sur tierce opposition",
  "Rétractation de prononcé de redressement judiciaire sur tierce opposition",
  "Autre rétractation sur tierce opposition",
];

type Row = [nature: string | null, date?: string, type?: string | null, more?: { text?: string; kind?: string }];
const OPENING = "Jugement d'ouverture de liquidation judiciaire";
const CLOSED = PAID[0];

/** The same notices, newest first, through both tools' answers. They must agree. */
function finding(...rows: Row[]) {
  const notices = rows.map(([nature, date, type = "initial", more = {}], i) => ({
    date: date ?? `2026-0${9 - i}-01`, notice_type: more.kind ?? "Avis initial",
    judgment: nature === null ? null : { nature, type, complementJugement: more.text ?? null },
  }));
  const check = frenchInsolvencyFinding("french-insolvency-check", {
    query: { siren: "123456789" }, insolvency_notices: notices.map(({ date, ...n }) => ({ publication_date: date, ...n })),
  });
  const [newest] = notices;
  const lookup = frenchInsolvencyFinding("fr-bodacc-lookup", {
    has_insolvency_filing: notices.length > 0,
    most_recent_insolvency: newest ? { date: newest.date, judgment_nature: newest.judgment?.nature ?? null, judgment_type: newest.judgment?.type ?? null, notice_type: newest.notice_type, summary: newest.judgment?.complementJugement ?? null } : null,
    announcements: notices.map((n) => ({ ...n, family: "collective" })),
  });
  expect(lookup).toEqual(check);
  return check;
}
const UNCLEAR = { severity: "medium", finding: expect.stringMatching(/does not settle whether a proceeding is still open/) };

describe("every judgment name seen in the French gazette", () => {
  it.each(HIGH)("high: %s", (nature, meaning) => {
    const expected = { severity: "high", finding: expect.stringMatching(meaning) };
    expect(finding([nature])).toMatchObject(expected);
    expect(finding([nature], [CLOSED])).toMatchObject(expected);
    expect(finding([nature], [PLAN[0]])).toMatchObject(expected);
  });
  it.each(PLAN)("repayment plan: %s", (nature) => {
    expect(finding([nature], [OPENING])).toMatchObject({ severity: "medium", finding: expect.stringMatching(/plan to repay creditors/) });
  });
  it.each(PAID)("clean: %s", (nature) => {
    expect(finding([nature], [OPENING])).toBeNull();
  });
  it.each(NEUTRAL)("changes nothing: %s", (nature) => {
    expect(finding([nature], [OPENING])).toMatchObject({ severity: "high" });
    expect(finding([nature], [CLOSED], [OPENING])).toBeNull();
    expect(finding([nature])).toMatchObject(UNCLEAR);
  });
  it.each(UNSPECIFIED)("unclear, never clean: %s", (nature) => {
    expect(finding([nature])).toMatchObject(UNCLEAR);
    expect(finding([nature], [CLOSED], [OPENING])).toMatchObject({ ...UNCLEAR, finding: expect.stringContaining(nature) });
    expect(finding([nature], [PLAN[0]], [OPENING])).toMatchObject(UNCLEAR);
    expect(finding([nature], [OPENING])).toMatchObject({ severity: "high" });
  });
  it.each(UNLISTED)("unclear whatever came before: %s", (nature) => {
    for (const older of [[], [CLOSED], [PLAN[0]], [OPENING]] as string[][]) {
      expect(finding([nature], ...older.map((o): Row => [o]))).toMatchObject(UNCLEAR);
    }
  });
  it("the code lists these names and no others", () => {
    const listed = [...HIGH.map(([n]) => n), ...PLAN, ...PAID, ...NEUTRAL, ...UNSPECIFIED];
    for (const nature of listed) expect(readFrenchJudgment(nature), nature).toBeDefined();
    for (const nature of UNLISTED) expect(readFrenchJudgment(nature), nature).toBeUndefined();
    expect(FRENCH_JUDGMENT_FORMS.size).toBe(listed.length);
  });
});

describe("only a whole known name reassures", () => {
  it.each([
    "Jugement de plan de redressement et la liquidation judiciaire",
    "Annulation du jugement de clôture pour extinction du passif",
    "Jugement refusant la clôture pour extinction du passif",
    "Jugement rejetant le plan de sauvegarde",
    "plan de redressement",
  ])("%s", (nature) => expect(finding([nature], [CLOSED])).toMatchObject(UNCLEAR));

  it("a notice without a readable judgment is unclear", () => {
    expect(finding([null], [CLOSED])).toMatchObject(UNCLEAR);
  });

  it("accents broken by the source, typographic apostrophes and extra spaces are still the same name", () => {
    expect(finding(["Jugement de clÃ´ture pour extinction du passif"])).toBeNull();
    expect(finding(["Jugement de clÃ´ture pour insuffisance d'actif"])).toMatchObject({ severity: "high", finding: expect.stringContaining("Jugement de clôture") });
    expect(finding(["DÃ©pÃ´t de l'Ã©tat des crÃ©ances"], [CLOSED])).toBeNull();
    expect(finding(["Jugement  de clôture pour insuffisance d’actif "])).toMatchObject({ severity: "high" });
  });
});

describe("a reassuring notice must stand on its own", () => {
  it.each([[CLOSED, "annule"], [CLOSED, null], [CLOSED, "rectificatif"], [PLAN[0], "annule"], [OPENING, "annule"]])(
    "%s of type %s is unclear", (nature, type) => expect(finding([nature, "2026-05-01", type])).toMatchObject(UNCLEAR));

  // Wording found in notices filed under "clôture pour extinction du passif"; case numbers are made up.
  it.each([
    "Jugement prononçant la clôture pour insuffisance d'actif",
    "jugement prononçant la clôture pour insuffisance d’actif de la procédure de liquidation judiciaire.",
    "Jugement prononçant la clôture de la procédure pour insufisance d'actif",
    "Jugement de clÃ´ture pour INSUFFISANCE d'actif",
    "Clôture pour insuffisance d'actif en lieu et place d'une clôture pour extinction du passif",
    "En lieu et place d'une clôture pour insuffisance d'actif",
  ])("filed as debts paid, but its text says otherwise: %s", (text) => {
    for (const kind of ["Avis initial", "Avis rectificatif"]) {
      expect(finding([CLOSED, "2026-05-01", "initial", { text, kind }], [OPENING, "2025-01-01"])).toMatchObject(UNCLEAR);
      expect(finding([CLOSED, "2026-05-01"], [CLOSED, "2026-05-01", "initial", { text, kind }])).toMatchObject(UNCLEAR);
    }
  });

  it.each([
    ["Avis initial", "Jugement prononçant la clôture de la procédure de liquidation judiciaire pour extinction du passif. N° RG : 00/00001"],
    ["Avis initial", "N° RG : 00/00002"],
    ["Avis rectificatif", "Jugement de clôture de la liquidation judiciaire par extinction du passif."],
    ["Avis rectificatif", "Jugement rectifiant une erreur matérielle dans un jugement antérieur, prononçant la clôture pour extinction du passif en lieu et place d'une clôture pour insuffisance d'actif"],
  ])("%s that does say the debts were paid is clean: %s", (kind, text) => {
    expect(finding([CLOSED, "2026-05-01", "initial", { text, kind }], [OPENING, "2025-01-01"])).toBeNull();
  });

  it.each([CLOSED, PLAN[0], OPENING])("a withdrawal is unclear even when its judgment says initial: %s", (nature) => {
    expect(finding([nature, "2026-05-01", "initial", { kind: "Avis d’annulation" }], [OPENING, "2025-01-01"])).toMatchObject(UNCLEAR);
  });

  it("something worse published the same day wins, in either order", () => {
    const day = "2026-05-01";
    for (const good of [CLOSED, PLAN[0]]) {
      expect(finding([good, day], [OPENING, day])).toMatchObject({ severity: "high" });
      expect(finding([OPENING, day], [good, day])).toMatchObject({ severity: "high" });
      expect(finding([good, day], ["Autre jugement d'ouverture", day])).toMatchObject(UNCLEAR);
      expect(finding([good, day], ["Autre arrêt de la Cour d'Appel", day])).toMatchObject(UNCLEAR);
    }
    expect(finding([CLOSED, day], [NEUTRAL[0], day], [OPENING, "2025-01-01"])).toBeNull();
  });
});

describe("no notices", () => {
  it("is clean only when the answer says so", () => {
    expect(finding()).toBeNull();
    expect(frenchInsolvencyFinding("french-insolvency-check", { result_count: 0 })).toMatchObject({ severity: "medium", finding: expect.stringMatching(/not checked/) });
    expect(frenchInsolvencyFinding("fr-bodacc-lookup", { siren: "123456789" })).toMatchObject({ severity: "medium", finding: expect.stringMatching(/not checked/) });
    expect(frenchInsolvencyFinding("fr-bodacc-lookup", { has_insolvency_filing: true, most_recent_insolvency: null, announcements: [] })).toMatchObject(UNCLEAR);
  });
});
