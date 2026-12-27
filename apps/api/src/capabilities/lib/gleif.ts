import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { CapabilityRefusalError, inputRefusal } from "../../lib/capability-refusal.js";
import { classifyNameMatch, foldDiacritics, nameCandidateRefusal } from "../../lib/company-name-match.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";

/** Shared, keyless GLEIF transport. Callers interpret HTTP and JSON:API errors. */
export const GLEIF_API = "https://api.gleif.org/api/v1";

export function gleifFetch(path: string): Promise<Response> {
  return fetch(`${GLEIF_API}${path}`, {
    headers: {
      Accept: "application/vnd.api+json",
      "User-Agent": STRALE_REGISTRY_USER_AGENT,
    },
    signal: AbortSignal.timeout(10000),
  });
}

/** The `lei` a caller sent, upper-cased; "" when none was. Anything else that is not a LEI is refused. */
export function sentLei(value: unknown): string {
  if (value === undefined || value === null) return "";
  const lei = typeof value === "string" ? value.trim().toUpperCase() : null;
  if (lei === "" || (lei !== null && /^[A-Z0-9]{20}$/.test(lei))) return lei;
  throw inputRefusal(
    "'lei' must be 20 letters and digits.",
    "lei",
    "Send the full 20-character LEI, or leave 'lei' out and send 'company_name'.",
  );
}

/** A legal form as written short, then written out. GLEIF stores either. */
const LEGAL_FORMS: string[][] = [
  ["GmbH", "Gesellschaft mit beschränkter Haftung"],
  ["AG", "Aktiengesellschaft"],
  ["KG", "Kommanditgesellschaft"],
  ["KGaA", "Kommanditgesellschaft auf Aktien"],
  ["OHG", "Offene Handelsgesellschaft"],
  ["eG", "eingetragene Genossenschaft"],
  ["UG", "Unternehmergesellschaft"],
  ["SE"],
  ["AB", "Aktiebolag", "Aktiebolaget"],
  ["AS", "Aksjeselskap"],
  ["ASA", "Allmennaksjeselskap"],
  ["A/S", "Aktieselskab"],
  ["ApS", "Anpartsselskab"],
  ["Oy", "Osakeyhtiö"],
  ["Oyj", "Julkinen osakeyhtiö"],
  ["B.V.", "Besloten Vennootschap"],
  ["N.V.", "Naamloze Vennootschap"],
  ["SA", "Société Anonyme", "Sociedad Anónima"],
  ["SAS", "Société par Actions Simplifiée"],
  ["SARL", "Société à Responsabilité Limitée"],
  ["S.p.A.", "Società per Azioni"],
  ["S.r.l.", "Società a responsabilità limitata"],
  ["S.L.", "Sociedad Limitada"],
  ["Ltd", "Limited"],
  ["PLC", "Public Limited Company"],
  ["LLC", "Limited Liability Company"],
  ["Inc", "Incorporated"],
  ["Corp", "Corporation"],
];
/** Forms that also open a name: "Aktiebolaget Exempel". */
const LEADING_FORMS = new Set(["AB", "AS", "A/S"]);

const word = (w: string) => foldDiacritics(w.toLowerCase()).replace(/[^\p{L}\p{N}/]/gu, "");

const SPELLINGS = LEGAL_FORMS.flatMap((spellings) =>
  spellings.map((s) => ({ short: spellings[0], long: spellings[1], written: s, words: s.split(" ").map(word) })),
).sort((a, b) => b.words.length - a.words.length);

/** A name apart from its legal form, so that the two can be compared separately. */
function readName(name: string) {
  const words = name.trim().split(/\s+/).filter((w) => word(w) !== "publ");
  const keys = words.map(word);
  const sits = (form: string[], at: number) => form.every((w, i) => keys[at + i] === w);
  for (const atStart of [false, true]) {
    for (const form of SPELLINGS) {
      const rest = words.length - form.words.length;
      if (rest < 1 || (atStart && !LEADING_FORMS.has(form.short)) || !sits(form.words, atStart ? 0 : rest)) continue;
      const stem = (atStart ? words.slice(form.words.length) : words.slice(0, rest)).join(" ");
      return { stem, form };
    }
  }
  return { stem: words.join(" "), form: undefined };
}

/** "Holding" and "Group" are dropped by the shared name comparison, but name another entity of a group. */
const groupWords = (name: string) => name.split(/\s+/).map(word).filter((w) => /^(holdings?|group)$/.test(w)).sort().join();

function sameName(asked: string, found: string): boolean {
  const a = readName(asked);
  const b = readName(found);
  if (a.form && b.form && a.form.short !== b.form.short) return false;
  if (groupWords(a.stem) !== groupWords(b.stem)) return false;
  return classifyNameMatch(a.stem, b.stem).match_confidence === "exact";
}

const PAGE_SIZE = 50;

/**
 * The LEI of the one entity with the name asked for. An entity under that legal
 * name goes before one under an alternative-language name, and an active one
 * before an inactive one. Anything else is refused.
 */
export async function findLeiByName(name: string, jurisdiction?: string): Promise<string> {
  // GLEIF matches the words as stored, so the legal form is also searched in its other spelling.
  const { stem, form } = readName(name);
  const other = form && (form.written === form.short ? form.long : form.short);
  const spellings = [name, ...(other ? [`${stem} ${other}`] : [])];

  const pages = await Promise.all(spellings.map(async (spelling) => {
    let url = `/lei-records?filter[entity.legalName]=${encodeURIComponent(spelling)}&page[size]=${PAGE_SIZE}`;
    if (jurisdiction) url += `&filter[entity.legalAddress.country]=${encodeURIComponent(jurisdiction)}`;
    const res = await gleifFetch(url);
    if (!res.ok) throw new Error(`GLEIF search returned HTTP ${res.status}`);
    const data = await readJsonWithLimit<any>(res);
    const records: any[] = data?.data ?? [];
    return { records, total: Number(data?.meta?.pagination?.total ?? records.length) };
  }));
  const records = [...new Map(pages.flatMap((p) => p.records).map((r) => [r?.attributes?.lei, r])).values()];
  if (records.length === 0) throw new Error(`No LEI found matching "${name}".`);

  const entity = (r: any) => r?.attributes?.entity ?? {};
  const legalName = (r: any): string => entity(r).legalName?.name ?? "";
  // Previous and trading names are left out: they can belong to someone else today.
  const alternativeName = (r: any): string | undefined =>
    (entity(r).otherNames ?? []).find(
      (n: any) => n?.type === "ALTERNATIVE_LANGUAGE_LEGAL_NAME" && sameName(name, n.name ?? ""),
    )?.name;

  let matches = records.filter((r) => sameName(name, legalName(r))).map((r) => ({ r, name: legalName(r) }));
  if (matches.length === 0) {
    matches = records.flatMap((r) => {
      const alternative = alternativeName(r);
      return alternative ? [{ r, name: alternative }] : [];
    });
  }

  const total = Math.max(...pages.map((p) => p.total));
  if (matches.length !== 1 && pages.some((p) => p.total > p.records.length)) {
    throw new CapabilityRefusalError(
      `Ambiguous LEI name "${name}": GLEIF has ${total} records for this search, too many to tell which is meant. ` +
        "Provide the 20-character 'lei', or the full registered name and a 'jurisdiction'.",
    );
  }
  if (matches.length === 0) {
    const closest = records.map(legalName).filter(Boolean).slice(0, 3).join(", ");
    throw new CapabilityRefusalError(
      `No confident LEI match for "${name}". GLEIF's search returned only other entities (closest: ${closest}). ` +
        "Provide the full registered name, or the 20-character 'lei'.",
    );
  }

  const active = matches.filter((m) => entity(m.r).status === "ACTIVE");
  const pool = active.length > 0 ? active : matches;
  if (pool.length === 1) return pool[0].r.attributes.lei;
  // Not pickByName: it reads a legal form written out as part of the name, and two different forms as the same.
  const listing = pool.slice(0, 5).map((m) => `${m.name} (${m.r.attributes.lei})`).join("; ");
  throw nameCandidateRefusal(
    `Ambiguous LEI name "${name}": ${pool.length} distinct registered entities have it: ${listing}. ` +
      "Provide the 20-character 'lei' to disambiguate.",
    "lei",
    pool.map((m) => ({ name: m.name, id: m.r.attributes.lei, match: "exact" })),
  );
}
