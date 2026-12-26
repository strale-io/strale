import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { editDistance } from "../lib/edit-distance.js";

/** Far longer than any registered company name; every character of one name is compared with the other. */
const MAX_NAME_LENGTH = 1_000;

// Company suffixes to strip for matching
const SUFFIXES: Array<[RegExp, string]> = [
  [/\b(aktiebolag|ab)\b/gi, ""],
  [/\b(aktieselskab|a\/s|as)\b/gi, ""],
  [/\b(incorporated|inc\.?)\b/gi, ""],
  [/\b(corporation|corp\.?)\b/gi, ""],
  [/\b(limited|ltd\.?)\b/gi, ""],
  [/\b(company|co\.?)\b/gi, ""],
  [/\b(gesellschaft mit beschränkter haftung|gmbh)\b/gi, ""],
  [/\b(aktiengesellschaft|ag)\b/gi, ""],
  [/\b(société anonyme|sa)\b/gi, ""],
  [/\b(société à responsabilité limitée|sarl)\b/gi, ""],
  [/\b(besloten vennootschap|bv)\b/gi, ""],
  [/\b(naamloze vennootschap|nv)\b/gi, ""],
  [/\b(sociedad limitada|sl)\b/gi, ""],
  [/\b(sociedad anónima|sa)\b/gi, ""],
  [/\b(società per azioni|spa)\b/gi, ""],
  [/\b(società a responsabilità limitata|srl)\b/gi, ""],
  [/\b(oy|oyj|ab)\b/gi, ""], // Finnish
  [/\b(pty|proprietary)\b/gi, ""], // Australian
  [/\b(plc|public limited company)\b/gi, ""],
  [/\b(llc)\b/gi, ""],
  [/\b(llp)\b/gi, ""],
  [/\b(holding|holdings|group)\b/gi, ""],
  [/\b(international|intl\.?)\b/gi, ""],
];

// Legal forms written letter by letter (S.A., S. p. A.). "sas", "sab", "cv",
// "slu", "sau" and "bvba" are not stripped, but must not be read letter by letter.
const DOTTED_FORMS = new Set(["sa", "sas", "nv", "bv", "sl", "spa", "srl", "sarl", "llc", "llp", "plc", "gmbh", "sab", "cv", "slu", "sau", "bvba"]);
// A whole run of single letters with dots, so nothing is cut out of a longer one.
const LETTER_RUN = /(?<![\p{L}\p{N}.])\p{L}\.(?:\s*\p{L}\.)*(?:\p{L}(?![\p{L}\p{N}.])|(?![\p{L}\p{N}]))/gu;
// What may follow a legal form: the end, punctuation (a dash included), or another legal form
// (also after "de", as in "S.A.B. de C.V.").
const AFTER_FORM = /^\s*(?:$|[,()[\]&/\-–—]|(?:de\s+)?(?:c\.\s*v\.|(?:cv|ab|as|a\/s|aktiebolag|inc|incorporated|corp|corporation|ltd|limited|co|company|gmbh|ag|sa|sarl|bv|nv|sl|spa|srl|oy|oyj|pty|proprietary|plc|llc|llp|holding|holdings|group|international|intl)(?![\p{L}\p{N}])))/u;
// SARL names no person's initials, so it is joined wherever it stands.
const DOTTED_SARL = /(?<![\p{L}\p{N}]|(?<![\p{L}\p{N}])\p{L}\.)s(?:\.\s*)?a(?:\.\s*)?r(?:\.\s*)?l(?![\p{L}\p{N}])\.?/gu;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Joins a dotted form after the start of a name. At the start it may be a person's initials (SARL aside). */
function joinDottedForms(name: string): string {
  const firstWord = name.search(LETTER_OR_DIGIT);
  return name.replace(LETTER_RUN, (run: string, at: number) => {
    const letters = run.replace(/[.\s]/g, "");
    const isForm = DOTTED_FORMS.has(letters) && at > firstWord && AFTER_FORM.test(name.slice(at + run.length));
    return isForm ? letters : run;
  });
}

function normalize(name: string): { normalized: string; suffixes: string[] } {
  let result = joinDottedForms(name.trim().toLowerCase().replace(DOTTED_SARL, "sarl "));
  const removed: string[] = [];

  for (const [pattern, replacement] of SUFFIXES) {
    const before = result;
    result = result.replace(pattern, replacement);
    if (result !== before) {
      const match = before.match(pattern);
      if (match) removed.push(match[0].trim());
    }
  }

  // Remove punctuation and extra spaces
  result = result.replace(/[.,&\-\/\\'"()]/g, " ").replace(/\s+/g, " ").trim();

  return { normalized: result, suffixes: removed };
}

function jaroWinkler(s1: string, s2: string): number {
  if (s1 === s2) return 1;
  const maxDist = Math.floor(Math.max(s1.length, s2.length) / 2) - 1;
  const s1Matches = new Array(s1.length).fill(false);
  const s2Matches = new Array(s2.length).fill(false);
  let matches = 0;
  let transpositions = 0;

  for (let i = 0; i < s1.length; i++) {
    const start = Math.max(0, i - maxDist);
    const end = Math.min(i + maxDist + 1, s2.length);
    for (let j = start; j < end; j++) {
      if (s2Matches[j] || s1[i] !== s2[j]) continue;
      s1Matches[i] = true;
      s2Matches[j] = true;
      matches++;
      break;
    }
  }

  if (matches === 0) return 0;

  let k = 0;
  for (let i = 0; i < s1.length; i++) {
    if (!s1Matches[i]) continue;
    while (!s2Matches[k]) k++;
    if (s1[i] !== s2[k]) transpositions++;
    k++;
  }

  const jaro = (matches / s1.length + matches / s2.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  for (let i = 0; i < Math.min(4, Math.min(s1.length, s2.length)); i++) {
    if (s1[i] === s2[i]) prefix++;
    else break;
  }

  return jaro + prefix * 0.1 * (1 - jaro);
}

function tokenOverlap(a: string, b: string): number {
  const tokensA = new Set(a.split(/\s+/));
  const tokensB = new Set(b.split(/\s+/));
  let intersection = 0;
  for (const t of tokensA) if (tokensB.has(t)) intersection++;
  const union = new Set([...tokensA, ...tokensB]).size;
  return union === 0 ? 0 : intersection / union;
}

registerCapability("company-name-match", async (input: CapabilityInput) => {
  const nameA = ((input.name_a as string) ?? "").trim();
  const nameB = ((input.name_b as string) ?? "").trim();

  if (!nameA || !nameB) throw new Error("Both 'name_a' and 'name_b' are required.");

  if (nameA.length > MAX_NAME_LENGTH) {
    throw inputRefusal(`'name_a' must be ${MAX_NAME_LENGTH} characters or fewer.`, "name_a", "Send 'name_a' as one company name, not a document.");
  }
  if (nameB.length > MAX_NAME_LENGTH) {
    throw inputRefusal(`'name_b' must be ${MAX_NAME_LENGTH} characters or fewer.`, "name_b", "Send 'name_b' as one company name, not a document.");
  }

  const normA = normalize(nameA);
  const normB = normalize(nameB);

  if (!normA.normalized || !normB.normalized) {
    return {
      output: {
        match: false, confidence: 0,
        name_a: nameA, name_b: nameB,
        normalized_a: normA.normalized, normalized_b: normB.normalized,
        suffixes_removed: { a: normA.suffixes, b: normB.suffixes },
        similarity_scores: { levenshtein: 0, jaro_winkler: 0, token_overlap: 0 },
      },
      provenance: { source: "strale-name-matcher", fetched_at: new Date().toISOString() },
    };
  }

  const maxLen = Math.max(normA.normalized.length, normB.normalized.length);
  const levDist = editDistance(normA.normalized, normB.normalized);
  const levSim = maxLen > 0 ? 1 - levDist / maxLen : 1;
  const jwSim = jaroWinkler(normA.normalized, normB.normalized);
  const tokenSim = tokenOverlap(normA.normalized, normB.normalized);

  // Weighted confidence
  const confidence = Math.round((jwSim * 0.4 + levSim * 0.3 + tokenSim * 0.3) * 100) / 100;
  const isMatch = confidence >= 0.7;

  return {
    output: {
      match: isMatch,
      confidence,
      name_a: nameA,
      name_b: nameB,
      normalized_a: normA.normalized,
      normalized_b: normB.normalized,
      suffixes_removed: { a: normA.suffixes, b: normB.suffixes },
      similarity_scores: {
        levenshtein: Math.round(levSim * 100) / 100,
        jaro_winkler: Math.round(jwSim * 100) / 100,
        token_overlap: Math.round(tokenSim * 100) / 100,
      },
    },
    provenance: { source: "strale-name-matcher", fetched_at: new Date().toISOString() },
  };
});
