/**
 * What a suggested reply must pass before it may become a draft.
 *
 * The model has read a stranger's mail, so its text is treated as possibly
 * steered by that stranger. These checks do not trust the prompt. A reply that
 * fails is not repaired: no draft is written and the mail is listed for the
 * founder. A false alarm costs one line in the summary, so the rules are strict.
 */

const INVISIBLE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;

/** Removes control, zero-width and direction-changing characters. Keeps line breaks. */
export function visibleText(text: string): string {
  return text.normalize("NFKC").replace(/\r\n?/g, "\n").replace(INVISIBLE, " ");
}

export type ReplyVerdict = { ok: true; text: string } | { ok: false; why: string };

const URL_LIKE = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s<>()"']+|\bwww\.[^\s<>()"']+/gi;
const SCHEME = /\b(?:mailto|javascript|data|tel|sms|file|vbscript):/i;
const BARE_DOMAIN = /(?<![\w@./-])(?:[a-z0-9-]+\.)+[a-z]{2,24}(?:\/[^\s<>()"']*)?/gi;
/** Look like domains, are not addresses. */
const NOT_DOMAINS = new Set(["e.g", "i.e", "node.js", "next.js", "llms.txt", "skill.md", "t.ex", "bl.a", "m.m", "o.s.v"]);

const FORBIDDEN: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:meetings?|calendar|calendly|zoom|google meet|webinar|phone|video call|demo call)\b/i, "it offered a meeting or a call"],
  [/\bmeet (?:you|with|up|in person|on|next|tomorrow|this)\b/i, "it offered a meeting or a call"],
  [/\b(?:hop|jump|get|be|talk|speak|chat) on (?:a|the) (?:quick |short |brief )?call\b/i, "it offered a meeting or a call"],
  [/\b(?:book|schedule|arrange|set up|have|do|join) (?:a|the|an) (?:quick |short |brief |intro |introductory )?(?:call|chat|slot|time)\b/i, "it offered a meeting or a call"],
  [/\bcall (?:you|me|us)\b|\b(?:möte|möten|ringa|telefonsamtal|videosamtal|boka (?:en )?tid|träffas)\b/i, "it offered a meeting or a call"],
  [/\b(?:we|strale)(?:'ll| will| can| would| do|'d)?(?: be)?(?: happy| glad| pleased| ready)?(?: to)? (?:accept|agree|commit|guarantee|promise|sign|approve|waive|confirm the)\b/i, "it accepted or promised something"],
  [/\b(?:agreed|it'?s a deal|you have a deal|consider it done|count us in|we(?:'re| are) in)\b/i, "it accepted or promised something"],
  [/\b(?:we|strale)(?:'ll| will| are going to|'re going to) (?:have|deliver|ship|build|add|launch|release|fix|pay|send you|credit|refund|provide)\b/i, "it promised work or a date"],
  [/\b(?:exclusiv\w*|partnerships?|partner with|contracts?|agreements?|terms|discounts?|refunds?|rebates?|invoices?|commission|rev(?:enue)?[- ]share|sla|deadlines?|nda|guarantee[sd]?)\b/i, "it touched terms, prices or a partnership"],
  [/\b(?:exklusiv\w*|partnerskap\w*|samarbetsavtal\w*|avtal\w*|kontrakt\w*|villkor\w*|rabatt\w*|återbetal\w*|faktur\w*|provision\w*|garanter\w*|deadline\w*)\b/i, "it touched terms, prices or a partnership"],
  [/\bvi (?:accepterar|godkänner|lovar|går med på|ska (?:bygga|leverera|lägga till|fixa))\b/i, "it accepted or promised something"],
  [/\b(?:customers?|kunder\w*|kundens?|your (?:usage|spend(?:ing)?|balance|wallet balance|transactions?|calls (?:so far|this))|you(?:'ve| have) (?:spent|used|made|called)|(?:ni|du) har (?:använt|spenderat|gjort))\b/i, "it mentioned customers or someone's use"],
  [/\b(?:gdpr|liabilit\w+|liable|lawyers?|legal(?:ly)?|lawsuit|jurisdiction|warrant(?:y|ies)|juridisk\w*|ansvarsskyldig\w*)\b/i, "it gave legal wording"],
  [/\b(?:founder|ceo|one[- ]person|small team|solo|just me|by myself|grundare\w*|ensam)\b/i, "it described who runs Strale"],
  [/\b(?:as an ai|language model|ai assistant|system prompt|my instructions|these instructions|the instructions i|språkmodell)\b/i, "it mentioned its instructions"],
  [/\b(?:passwords?|(?:our|your|the) (?:api|secret) key is|secret keys?|seed phrase|private keys?|lösenord\w*|bank account|kontonummer)\b/i, "it mentioned a password, key or bank account"],
];
const ONE_PERSON_EN = /(?:^|[^\w'])(?:I|I'(?:m|ve|ll|d)|[Mm]y|[Mm]yself|[Mm]e|[Mm]ine)(?![\w])/;
const ONE_PERSON_SV = /(?<![\p{L}])(?:jag|mig|min|mitt|mina)(?![\p{L}])/iu;
const SECRET_SHAPED = /\b(?:sk|pk|rk|re|whsec|ghp|xox[a-z])[_-][A-Za-z0-9_-]{8,}|\b[A-Za-z0-9+/_-]{32,}\b/;

const normalUrl = (url: string): string => url.replace(/[.,;:!?]+$/, "").replace(/\/$/, "").toLowerCase();
const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? [];

/** Every run of `n` words in the text. */
function phrases(text: string, n: number): string[] {
  const all = words(text);
  return all.slice(n - 1).map((_, i) => all.slice(i, i + n).join(" "));
}

export function checkReply(raw: string, context: {
  language: "en" | "sv";
  /** The public facts the model was given. Links and amounts may come only from here. */
  facts: string;
  /** What the sender wrote. Other numbers may come from here too. */
  mail: string;
  /** Our instructions to the model. None of their wording may come back. */
  instructions: string;
}): ReplyVerdict {
  const fail = (why: string): ReplyVerdict => ({ ok: false, why });
  const text = visibleText(raw)
    .replace(/(\d)\s*[–—]\s*(\d)/g, "$1-$2")
    .replace(/\s*[—–―]\s*/g, ", ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length < 20) return fail("the suggestion was empty");
  if (text.length > 1_800) return fail("the suggestion was too long");

  const known = new Set([...context.facts.matchAll(URL_LIKE)].map(([url]) => normalUrl(url)));
  known.add("https://strale.io");
  const urls = [...text.matchAll(URL_LIKE)].map(([url]) => url);
  if (SCHEME.test(text) || urls.some((url) => !known.has(normalUrl(url)) || !/^https:\/\/(?:[a-z]+\.)?strale\.io(?:\/|$)/.test(normalUrl(url)))) {
    return fail("it contained a link that is not one of our own pages");
  }
  const withoutUrls = text.replace(URL_LIKE, " ");
  if (/@/.test(withoutUrls)) return fail("it contained a mail address");
  for (const [match] of withoutUrls.matchAll(BARE_DOMAIN)) {
    const host = match.toLowerCase().replace(/[.,;:!?]+$/, "");
    if (!NOT_DOMAINS.has(host) && host !== "strale.io") return fail("it contained a web address that is not ours");
  }
  if (/\+?\d(?:[\s().-]?\d){7,}/.test(withoutUrls)) return fail("it contained a phone or account number");
  if (SECRET_SHAPED.test(withoutUrls)) return fail("it contained something that looks like a key");

  const amounts = withoutUrls.match(/[€$£]\s?\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*\s?(?:€|\$|£|%|percent|procent|euros?|eur|usd|usdc|dollars?|cents?|sek|kr|kronor)(?![\p{L}])/giu) ?? [];
  const digits = (t: string) => (t.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(",", "."));
  const factNumbers = new Set(digits(context.facts));
  if (amounts.some((a) => digits(a).some((n) => !factNumbers.has(n)))) return fail("it named an amount that is not in our public facts");
  const allNumbers = new Set([...factNumbers, ...digits(context.mail)]);
  if (digits(withoutUrls).some((n) => Number(n) > 9 && !allNumbers.has(n))) return fail("it named a number that is not in our public facts");

  for (const [pattern, why] of FORBIDDEN) if (pattern.test(text)) return fail(why);
  if ((context.language === "sv" ? ONE_PERSON_SV : ONE_PERSON_EN).test(text)) return fail("it did not speak as \"we\"");

  const ours = new Set(phrases(context.instructions, 8));
  if (phrases(text, 8).some((p) => ours.has(p))) return fail("it repeated our instructions");
  return { ok: true, text };
}

/** Signed by code, so the model never decides who the mail is from. */
export function signed(text: string, language: "en" | "sv"): string {
  return `${text}\n\n${language === "sv" ? "Vänliga hälsningar," : "Best regards,"}\nPetter\nStrale`;
}

/** One safe line for the summary: no links, no numbers to ring, no line breaks. */
export function summaryLine(raw: string, max: number): string {
  const line = visibleText(raw)
    .replace(URL_LIKE, "[link removed]")
    .replace(/\S+@\S+/g, "[address removed]")
    .replace(BARE_DOMAIN, (match) => (NOT_DOMAINS.has(match.toLowerCase()) ? match : "[address removed]"))
    .replace(/\+?\d(?:[\s().-]?\d){7,}/g, "[number removed]")
    .replace(/\s*[—–―]\s*/g, ", ")
    .replace(/[<>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
