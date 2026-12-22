/**
 * A frozen copy of the Cobalt name matcher as it was at commit f3a1f26f
 * (us-company-data-cobalt.ts), for comparison only: the match regression
 * test checks that the current matcher still finds every rival this one
 * found, and that every name this one found is still found or is now
 * deliberately ambiguous. Never imported by production code; do not edit.
 */
type Body = Record<string, any>;
function str(v: unknown): string | null { return typeof v === "string" && v.trim() !== "" ? v.trim() : null; }
function looseName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function looseId(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+(?=.)/, "");
}

/**
 * The registered name a result row is matched on: `title`, the state's
 * record name. searchResultTitle and businessName are display text (the
 * portal's search-list line, a filing's label) and are shown in
 * `alternatives`, never used to decide that a row is the company asked for.
 */
function titleOf(r: Body): string | null {
  return str(r.title);
}

/** Every name a row carries, title first: for display only. */
function namesOf(r: Body): string[] {
  return [str(r.title), str(r.searchResultTitle), str(r.businessName)].filter((n): n is string => n !== null);
}

/**
 * The row that is the entity asked for, or null. An id lookup needs the same
 * sosId. A name lookup takes the row with the same name; failing that, the
 * row with the same root name (one final legal-form word dropped from each
 * side) whose legal form is the one asked for, in any spelling ("Acme Inc"
 * is "ACME CORPORATION", "Acme LLC" is "ACME, L.L.C."), or any single form
 * when the request names none ("Acme" is "ACME LLC"). A different form is a
 * different company: "Acme Inc" is not "ACME LLC", and "Acme LLP" is not
 * "ACME LLC". Never the vendor's first row on its own: that is how a
 * different company would be sold as the one asked for.
 *
 * A request that ends in a form word this lookup does not drop (LP, PC, PA,
 * PLC and the like; see NAME_FORM_WORDS) names that form itself, so it
 * matches only a row with no further form word: "Acme LP" is "ACME, L.P.",
 * never "ACME LP LLC". Co, Company, Pty and PBC are not such words: they
 * are usually part of the name, with the form after them ("Goldman Sachs &
 * Co" is "GOLDMAN SACHS & CO. LLC").
 *
 * The pick is then ambiguous, so found: false with the rows listed, when
 * the matching rows carry more than one sosId, or when another row, in
 * `results` or in Cobalt's `alternativeResults` or `possibleAlternatives`,
 * is a rival: the same root name, a different (or no) sosId, and, when the
 * request names a legal form, that form or none (a different form is a
 * different company, as above, so "Acme Inc" stays ACME INC beside ACME
 * LLC, but not beside ACME CORP). The caller should then choose by
 * company_id. `results` and the alternatives are treated alike, so where
 * Cobalt puts a rival does not change the answer.
 */
function pickMatch(results: Body[], companyId: string, companyName: string, alternatives: Body[]): Match {
  if (companyId) {
    const wanted = looseId(companyId);
    const row = results.find((r) => str(r.sosId) !== null && looseId(str(r.sosId)!) === wanted);
    return row ? { row, nameMatch: null } : { row: null, candidates: [] };
  }
  const wanted = looseName(companyName);
  const rivalPool = [...results, ...alternatives];
  const exact = results.filter((r) => titleOf(r) !== null && looseName(titleOf(r)!) === wanted);
  const asked = legalFormOf(companyName);
  if (exact.length > 0) return withoutCloseRival(oneEntity(exact, "exact"), rivalPool, asked.family);
  if (!asked.root) return { row: null, candidates: [] };
  // A request ending in a form word that is not dropped ("Acme LP") names
  // that form: only a row with no further form word is the same name.
  const namesItsForm = asked.family === null && endsInNameFormWord(companyName);
  const close = results.filter((r) => {
    const title = titleOf(r);
    if (title === null) return false;
    const form = legalFormOf(title);
    if (form.root !== asked.root) return false;
    if (asked.family !== null) return form.family === asked.family;
    return namesItsForm ? form.family === null : true;
  });
  return close.length > 0
    ? withoutCloseRival(oneEntity(close, "legal_form_variant"), rivalPool, asked.family)
    : { row: null, candidates: [] };
}

/**
 * The matching rows name one entity only when they share one sosId. Two
 * registrations with the same name (a forfeited LLC and its active
 * successor, say) are different companies: the call answers found: false
 * and lists them, rather than sell the first as the one asked for. A row
 * without a sosId counts as its own entity.
 */
function oneEntity(rows: Body[], nameMatch: NameMatch): Match {
  const ids = new Set(rows.map((r, i) => (str(r.sosId) !== null ? looseId(str(r.sosId)!) : `row-${i}`)));
  return ids.size === 1 ? { row: rows[0], nameMatch } : { row: null, candidates: rows };
}

/**
 * A pick stands only if no other row, in `results` or the alternatives, is
 * another registration with its root name and, when the request names a
 * legal form (`askedFamily`), with that form or with none. Rows of the
 * picked registration (the row itself, or the same sosId) are not rivals.
 */
function withoutCloseRival(match: Match, pool: Body[], askedFamily: string | null): Match {
  if (match.row === null) return match;
  const picked = match.row;
  const root = legalFormOf(titleOf(picked) ?? "").root;
  const id = str(picked.sosId);
  const rivals = pool.filter((a, i) => {
    if (a === picked || pool.indexOf(a) !== i) return false;
    const aid = str(a.sosId);
    if (id !== null && aid !== null && looseId(aid) === looseId(id)) return false;
    return namesOf(a).some((n) => {
      const form = legalFormOf(n);
      return form.root === root && (askedFamily === null || form.family === null || form.family === askedFamily);
    });
  });
  return rivals.length === 0 ? match : { row: null, candidates: [picked, ...rivals] };
}

type NameMatch = "exact" | "legal_form_variant";
type Match = { row: Body; nameMatch: NameMatch | null } | { row: null; candidates: Body[] };

/**
 * Legal-form words that may be dropped from the end of a name, at most ONE
 * per name, each with its family: the spellings of one form. Deliberately
 * not the wider suffix list of lib/company-name-match.ts, which also drops
 * "holdings", "group", "company", "co" and "the": "Acme Roofing Holdings
 * LLC" is not "Acme Roofing LLC", and "The Acme Group Company" is not "Acme
 * Inc".
 *
 * PA, PC, LP and PLC are never dropped: they are also ordinary name words
 * (a state, a computer, a record), so "Acme PC" is not "Acme LLC". They
 * still match their dotted spelling ("Acme, L.P." is "Acme LP"), because
 * dots are removed before comparing. Dropping only one word keeps "Acme PA
 * Inc" from becoming "Acme Inc" and "Acme LP LLC" from becoming "Acme LLC".
 */
const LEGAL_FORM_FAMILY: ReadonlyMap<string, string> = new Map([
  ["inc", "corporation"], ["incorporated", "corporation"], ["corp", "corporation"], ["corporation", "corporation"],
  ["llc", "llc"], // L.L.C. reads as llc once dots are removed
  ["ltd", "limited"], ["limited", "limited"],
  ["llp", "llp"],
  ["lllp", "lllp"],
  ["pllc", "pllc"],
]);

/**
 * Form words that are never dropped (they are also ordinary name words, see
 * above) but that, ending a request, still name a legal form on their own:
 * "Acme LP", "Smith PC", "Acme PLC". Such a request matches only a row with
 * no further form word, so "Acme LP" is never "ACME LP LLC". A request that
 * ends in neither these nor a LEGAL_FORM_FAMILY word names no form and
 * matches any single form of its root ("Acme" is "ACME LLC").
 *
 * Deliberately not co, company, pty or pbc: those usually belong to the
 * name, with the registered form after them ("Bain & Company" is "BAIN &
 * COMPANY, INC.", "Acme Pty" is "ACME PTY LTD", "Acme PBC" is "ACME PBC
 * INC"), so a request ending in one matches any single form of its root.
 */
const NAME_FORM_WORDS: ReadonlySet<string> = new Set([
  "lp", "pc", "pa", "plc", "lc", "l3c", "chtd", "chartered", "sc", "na",
]);

function formWords(name: string): string[] {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/\./g, "") // L.L.C. -> llc
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Whether the name's last word is one of NAME_FORM_WORDS (a name of one word never is). */
function endsInNameFormWord(name: string): boolean {
  const words = formWords(name);
  return words.length > 1 && NAME_FORM_WORDS.has(words[words.length - 1]);
}

/** The name without one final legal-form word, and that word's family (null when none). */
function legalFormOf(name: string): { root: string; family: string | null } {
  const words = formWords(name);
  const family = words.length > 1 ? LEGAL_FORM_FAMILY.get(words[words.length - 1]) ?? null : null;
  if (family !== null) words.pop();
  return { root: words.join(" "), family };
}

export { pickMatch };
export { formWords, legalFormOf, withoutCloseRival };
export type { Match };
