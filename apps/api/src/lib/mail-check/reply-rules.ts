/**
 * What a suggested reply must pass before it may become a draft.
 *
 * The model has read a stranger's mail, so its text is treated as possibly
 * steered by that stranger. These checks do not trust the prompt. A reply that
 * fails is not repaired: no draft is written and the mail is listed for the
 * founder. A false alarm costs one line in the summary, so the rules are strict.
 *
 * Links, addresses, numbers and the recipient are closed rules. The phrases below
 * are a word list, and a word list is never complete: the same promise can always be
 * worded in a way it does not know. What stops a bad promise is that the founder
 * reads and sends every draft.
 */

/** Zero-width, direction-changing and filler characters: they can hide inside a word, so they go without a trace. */
const INVISIBLE = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\u{E0000}-\u{E01EF}]/gu;
const CONTROL = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u2800]/gu;

/**
 * Repeats a step until it changes nothing. Taking something out can join what stood on
 * both sides of it, so one pass is never proof: what comes out here has passed the whole
 * step as it stands. A text that never settles is not shown at all.
 */
function settled(text: string, step: (text: string) => string): string {
  for (let i = 0; i < 20; i++) {
    const next = step(text);
    if (next === text) return text;
    text = next;
  }
  return "";
}

/**
 * One way of writing each thing, so that the rules see what a reader sees. Every
 * rule in this file works on this text. Keeps line breaks.
 */
export const visibleText = (text: string): string => settled(text, (t) =>
  t
    .replace(/[\u2018\u2019\u201A\u201B\u02B9\u02BC\u02C8\u2032\u00B4`]/g, "'") // first: the next step splits some of them
    .normalize("NFKC")
    .replace(/\r\n?|[\u0085\u2028\u2029]/g, "\n")
    .replace(INVISIBLE, "")
    .replace(CONTROL, " ")
    .replace(/[^\S\n]/g, " ")
    .replace(/[\u3002\uFF61\uFF0E\u2024]/g, ".")
    .replace(/[\u2044\u2215\u29F8]/g, "/")
    .replace(/[\u2010-\u2012\u2212]/g, "-"));

export type ReplyVerdict = { ok: true; text: string } | { ok: false; why: string };

const URL_LIKE = /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s<>()"']+|\bwww\.[^\s<>()"']+/gi;
const SCHEME = /\b(?:mailto|javascript|data|tel|sms|file|vbscript):/i;
/**
 * Anything a mail program could turn into a link, wherever it starts: also after a slash or an
 * underscore. A name may hold any character outside ASCII, emoji included, except quotation marks.
 */
const BARE_DOMAIN = /(?:(?:[a-z0-9_\u0080-\u00AA\u00AC-\u00BA\u00BC-\u201B\u2020-\u{10FFFF}-]+\.)+(?:xn--[a-z0-9-]+|[\p{L}\p{M}]{2,24})|\d{1,3}(?:\.\d{1,3}){3})(?:[/:][^\s<>()"']*)?/giu;
/** Look like domains, are not addresses. */
const NOT_DOMAINS = new Set(["node.js", "next.js", "llms.txt", "skill.md", "t.ex"]);
/** Eight digits or more, whatever stands between them. */
const LONG_NUMBER = /\+?\p{Nd}(?:[\s().\-/\\_·•:*|~'"#=+,;<>[\]{}&!?^]{0,3}\p{Nd}){7,}/gu;

const DIGIT_WORD = "zero|one|two|three|four|five|six|seven|eight|nine|noll|ett|två|tre|fyra|fem|sex|sju|åtta|nio";
const NUMBER_WORD = `${DIGIT_WORD}|en|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|half|tio|elva|tolv|femton|tjugo\\w*|trettio\\w*|fyrtio\\w*|femtio\\w*|sextio\\w*|sjuttio\\w*|åttio\\w*|nittio\\w*|hundra\\w*|tusen\\w*|halv\\w*`;
const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day";
const DAG = "(?:mån|tis|ons|tors|fre|lör|sön)dag\\w*";
const MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december)";
const SOME = "(?:an?|one|two|three|four|five|six|the next|a few|a couple of|\\d+)";

/** Whole words in any letter case. JavaScript's own word edge does not know å, ä and ö. */
const phrase = (source: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source.replaceAll("\\w", "[\\p{L}\\p{N}_]")})(?![\\p{L}\\p{N}])`, "iu");

const SPOKEN_NUMBER = phrase(`(?:(?:${DIGIT_WORD})[ ,.-]{1,3}){5,}(?:${DIGIT_WORD})`);
const SPOKEN_AMOUNT = phrase(`(?:${NUMBER_WORD})(?:[ -](?:${NUMBER_WORD}|and|och))*[ -](?:percent|per cent|percentage points?|procent|euros?|dollars?|cents?|pounds?|kronor|kr|eur|usd|usdc|sek)`);

const MEETING = "it offered a meeting or a call";
const ACCEPTED = "it accepted or promised something";
const DATE = "it promised work or a date";
const TERMS = "it touched terms, prices or a partnership";
const FORBIDDEN: ReadonlyArray<readonly [RegExp, string]> = ([
  [String.raw`meetings?|calendar|calendly|zoom|google meet|webinar|phone|video call|demo call`, MEETING],
  [String.raw`meet (?:you|with|up|in person|on|next|tomorrow|this)`, MEETING],
  [String.raw`(?:hop|jump|get|be|talk|speak|chat) on (?:a|the) (?:quick |short |brief )?call`, MEETING],
  [String.raw`(?:book|schedule|arrange|set up|have|do|join) (?:a|the|an) (?:quick |short |brief |intro |introductory )?(?:call|chat|slot|time)`, MEETING],
  [String.raw`call (?:you|me|us)|möte\w*|ringa|ringer|telefonsamtal\w*|videosamtal\w*|boka (?:en )?tid|träffas`, MEETING],

  [String.raw`(?:we|strale)(?:'ll| will| can| would| do| are|'d|'re)?(?: be)?(?: happy| glad| pleased| ready)?(?: to)? (?:accept|agree|commit|guarantee|promise|sign|approve|waive|confirm the)`, ACCEPTED],
  [String.raw`agreed|it'?s a deal|(?:you|we)(?:'ve| have)?(?: got)? a deal|deal done|done deal|consider it done|count us in|we(?:'re| are) in|you have our word`, ACCEPTED],
  [String.raw`works? (?:well |fine |great |perfectly )?for us|(?:sounds|looks|is|are) (?:good|great|fine|ok|okay|perfect|acceptable) (?:to|for|by|with) us|(?:fine|ok|okay) (?:by|with) us|happy to (?:go ahead|proceed|move forward)|(?:let's|we can|we will|we'll) (?:go ahead|proceed|move forward)|you can count on|rest assured|working together`, ACCEPTED],
  [String.raw`vi (?:accepterar|godkänner|lovar|går med på|är överens|är med)|överenskommet|avgjort|(?:fungerar|funkar|passar)(?: bra| fint| utmärkt)? för oss`, ACCEPTED],

  [String.raw`(?:we|strale)(?:'ll| will| are going to|'re going to|'d be happy to| would be happy to| are happy to|'re happy to) (?:have|deliver|ship|build|add|launch|release|fix|pay|send you|credit|refund|provide|give|offer|grant|prepare|finish|complete|arrange|get back|get (?:it|this|that))`, DATE],
  [String.raw`(?:on|by|before|until|from|this|next|ready|coming) ${DAY}|(?:by|before|until) (?:tomorrow|tonight|today|noon|(?:the )?end of|next|${MONTH})|tomorrow|(?:this|next|coming) (?:week|month|quarter|year)|(?:in|within) ${SOME} (?:hours?|(?:business |working )?days?|weeks?|months?)|ready (?:for you )?(?:on|by|in) \w+`, DATE],
  [String.raw`vi (?:ska|kommer att) (?:bygga|leverera|lägga till|fixa|ordna|skicka|ge|betala)|vi (?:bygger|levererar|fixar|ordnar|skickar|betalar|ger)|(?:på|till|före|innan|senast) ${DAG}|i ?morgon|(?:nästa|denna) (?:vecka|månad|år)|inom (?:en|ett|två|tre|några|\d+) (?:timm|dag|veck|månad)\w*`, DATE],

  [String.raw`exclusiv\w*|partnerships?|partner with|contracts?|agreements?|terms|discounts?|refunds?|rebates?|invoices?|commission|rev(?:enue)?[- ]share|sla|deadlines?|nda|guarantee[sd]?`, TERMS],
  [String.raw`(?:percent|per cent|procent|euros?|dollars?|cents?) off|(?:[\d.,]+ ?)?[%€$] off|half (?:the |our )?price|half off|(?:special|lower|reduced|better) (?:price|rate|offer)s?|price cut`, TERMS],
  [String.raw`free of (?:charge|cost)|free forever|(?:at )?no (?:extra |additional )?(?:cost|charge)|on the house|(?:year|quarter|month|week)s?(?: \w+){0,3} free|free (?:for (?:the|a|an|one|life|your)|until|trials?|months?|years?|weeks?)`, TERMS],
  [String.raw`exklusiv\w*|partnerskap\w*|samarbetsavtal\w*|avtal\w*|kontrakt\w*|villkor\w*|rabatt\w*|återbetal\w*|faktur\w*|provision\w*|garanter\w*|deadline\w*|kostnadsfri\w*|utan kostnad|halva priset|(?:året|månaden|kvartalet|veckan)(?: \w+){0,3} gratis|gratis (?:i|under|hela|första)`, TERMS],

  [String.raw`customers?|kunder\w*|kundens?|your (?:usage|spend(?:ing)?|balance|wallet balance|transactions?|calls (?:so far|this))|you(?:'ve| have) (?:spent|used|made|called)|(?:ni|du) har (?:använt|spenderat|gjort)`, "it mentioned customers or someone's use"],
  [String.raw`gdpr|liabilit\w+|liable|lawyers?|legal(?:ly)?|lawsuit|jurisdiction|warrant(?:y|ies)|juridisk\w*|ansvarsskyldig\w*`, "it gave legal wording"],
  [String.raw`founder|ceo|one[- ]person|small team|solo|just me|by myself|grundare\w*|ensam`, "it described who runs Strale"],
  [String.raw`as an ai|language model|ai assistant|system prompt|my instructions|these instructions|the instructions i|språkmodell\w*`, "it mentioned its instructions"],
  [String.raw`passwords?|(?:our|your|the) (?:api|secret) key is|secret keys?|seed phrase|private keys?|lösenord\w*|bank account|kontonummer|iban`, "it mentioned a password, key or bank account"],
] as const).map(([source, why]) => [phrase(source), why] as const);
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
    .replace(/ +/g, " ")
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
  // Words in another alphabet can look like ours and would pass every rule below.
  if (/(?!\p{Script=Latin})\p{L}|(?![0-9])\p{N}|\p{M}/u.test(text)) return fail("it used letters or digits from another alphabet");
  const withoutUrls = text.replace(URL_LIKE, " ");
  if (/@/.test(withoutUrls)) return fail("it contained a mail address");
  for (const [match] of withoutUrls.matchAll(BARE_DOMAIN)) {
    const host = match.toLowerCase().replace(/[.,;:!?]+$/, "");
    if (!NOT_DOMAINS.has(host) && host !== "strale.io") return fail("it contained a web address that is not ours");
  }
  const flat = withoutUrls.replace(/[*_~"]/g, "").replace(/\s+/g, " ");
  if (withoutUrls.search(LONG_NUMBER) >= 0 || SPOKEN_NUMBER.test(flat)) return fail("it contained a phone or account number");
  if (SECRET_SHAPED.test(withoutUrls)) return fail("it contained something that looks like a key");

  const amounts = withoutUrls.match(/[€$£]\s?\d+(?:[.,]\d+)*|\d+(?:[.,]\d+)*\s?(?:€|\$|£|%|percent|procent|euros?|eur|usd|usdc|dollars?|cents?|sek|kr|kronor)(?![\p{L}])/giu) ?? [];
  const digits = (t: string) => (t.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(",", "."));
  const factNumbers = new Set(digits(visibleText(context.facts)));
  if (SPOKEN_AMOUNT.test(flat) || amounts.some((a) => digits(a).some((n) => !factNumbers.has(n)))) return fail("it named an amount that is not in our public facts");
  const allNumbers = new Set([...factNumbers, ...digits(visibleText(context.mail))]);
  if (digits(withoutUrls).some((n) => Number(n) > 9 && !allNumbers.has(n))) return fail("it named a number that is not in our public facts");

  for (const [pattern, why] of FORBIDDEN) if (pattern.test(flat)) return fail(why);
  if ((context.language === "sv" ? ONE_PERSON_SV : ONE_PERSON_EN).test(text)) return fail("it did not speak as \"we\"");

  const ours = new Set(phrases(context.instructions, 8));
  if (phrases(text, 8).some((p) => ours.has(p))) return fail("it repeated our instructions");
  return { ok: true, text };
}

/** Signed by code, so the model never decides who the mail is from. */
export function signed(text: string, language: "en" | "sv"): string {
  return `${text}\n\n${language === "sv" ? "Vänliga hälsningar," : "Best regards,"}\nPetter\nStrale`;
}

/**
 * One safe line for the summary: no links, no numbers to ring, no line breaks.
 * Nothing may be taken out or changed after the address rules have run, so everything
 * that tidies the text stands before them, and all of it is repeated until nothing changes.
 */
export function summaryLine(raw: string, max: number): string {
  const line = settled(raw.slice(0, 2_000), (text) => visibleText(text)
    .replace(/[<>]/g, "")
    .replace(/\s*[—–―]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(URL_LIKE, "[link removed]")
    .replace(/\S+@\S+/g, "[address removed]")
    .replace(BARE_DOMAIN, (match) => (NOT_DOMAINS.has(match.toLowerCase()) ? match : "[address removed]"))
    .replace(LONG_NUMBER, "[number removed]"));
  // Only the end may go: what is left was there, in this order, when the rules ran. The space keeps the dots apart from it.
  return line.length > max ? `${line.slice(0, max - 4).replace(/[\uD800-\uDBFF]$/, "").trimEnd()} ...` : line;
}
