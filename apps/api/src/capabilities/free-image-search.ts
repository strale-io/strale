import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { registerCapability, type CapabilityInput } from "./index.js";
import { visible } from "./lib/page-text.js";
import { WikimediaCall } from "./lib/wikimedia.js";
import { readWholeNumber } from "../lib/capability-input.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

/**
 * free-image-search — pictures on Wikimedia Commons that may be reused, also
 * commercially, each with its licence and a credit line ready to paste.
 *
 * Facts and links only: no picture is copied, hosted or passed on.
 *
 * Data rule DEC-20261023-A: the Wikimedia Foundation's own API
 * (lib/vendor-terms.data.json). Each picture has its own licence, so the rule
 * here is an allow-list: CC0, public domain, CC BY and CC BY-SA, and only when
 * Commons' licence code, name and address agree. Everything else is left out
 * and counted, as is a picture that needs a credit but names nobody to credit.
 */

const LABEL = "Wikimedia Commons";
const MAX_QUERY_CHARS = 150;
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 30;
const MAX_MIN_WIDTH = 20_000;
/** What one search looks through. Commons' most for a caller without an account. */
const LOOKED_AT = 50;
const PREVIEW_WIDTH = 500;
const MAX_CREDIT_CHARS = 200;
/** Far above any real credit, which is markup of a few hundred characters. */
const MAX_MARKUP_CHARS = 10_000;

const FIELDS = ["License", "LicenseShortName", "LicenseUrl", "AttributionRequired", "Attribution", "Artist", "Restrictions", "NonFree", "DeletionReason"] as const;
type Field = (typeof FIELDS)[number];

interface ImageInfo {
  url?: string;
  descriptionurl?: string;
  thumburl?: string;
  width?: number;
  height?: number;
  size?: number;
  mime?: string;
  extmetadata?: Partial<Record<Field, { value?: unknown }>>;
}
interface SearchReply {
  query?: { pages?: { title?: string; index?: number; imageinfo?: ImageInfo[] }[] };
}

// ─── Licences ────────────────────────────────────────────────────────────────

interface Licence {
  name: string;
  url: string | null;
  credit_required: boolean;
  conditions: string;
}

const CREDIT = "Give the credit, link the licence and say if you changed the picture.";

/** The licence, or null for one that is not on the list or whose parts do not agree. */
export function readLicence(code: string, name: string, address: string): Licence | null {
  if (code === "pd" && name === "Public domain") {
    return { name, url: address.startsWith("https://creativecommons.org/publicdomain/") ? address : null, credit_required: false, conditions: "Marked as public domain on Commons. Check on the file page that this holds in your country." };
  }
  const path = /^https?:\/\/creativecommons\.org(\/.+)$/.exec(address)?.[1] ?? "";
  if (code === "cc0" && name === "CC0" && path.startsWith("/publicdomain/zero/1.0")) {
    return { name: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/", credit_required: false, conditions: "No conditions. A credit is good manners." };
  }
  // "cc-by-sa-3.0-ee", "CC BY-SA 3.0 ee", ".../by-sa/3.0/ee/deed.en": kind, version and country three times.
  const c = /^cc-(by(?:-sa)?)-(\d\.\d)(?:-([a-z]{2,4}))?$/.exec(code);
  const n = /^CC (BY(?:-SA)?) (\d\.\d)(?: ([a-z]{2,4}))?$/i.exec(name);
  const a = /^\/licenses\/(by(?:-sa)?)\/(\d\.\d)(?:\/([a-z]{2,4}))?(?:\/(?:deed\.[a-z-]+)?)?$/.exec(path);
  if (!c || !n || !a) return null;
  const same = [1, 2, 3].every((i) => c[i] === a[i] && c[i] === n[i]?.toLowerCase());
  if (!same) return null;
  return {
    name: `CC ${c[1].toUpperCase()} ${c[2]}${c[3] ? ` ${c[3]}` : ""}`,
    url: `https://creativecommons.org/licenses/${c[1]}/${c[2]}/${c[3] ? `${c[3]}/` : ""}`,
    credit_required: true,
    conditions: c[1] === "by-sa" ? `${CREDIT} Share a changed picture under the same licence.` : CREDIT,
  };
}

// ─── One picture ─────────────────────────────────────────────────────────────

/** Elements that start a line or a cell of their own. */
const OWN_LINE = new Set(["br", "p", "div", "li", "ul", "ol", "dl", "dt", "dd", "table", "tr", "th", "td", "blockquote", "hr"]);

/** The text a reader sees, each line on its own. Commons repeats names in an element that is not shown. */
function shownText(node: DefaultTreeAdapterMap["node"]): string {
  if ("value" in node) return node.value.replace(/\s+/g, " ");
  if (!("childNodes" in node)) return "";
  if ("attrs" in node && node.attrs.some((a) => a.name === "style" && /display\s*:\s*none/i.test(a.value))) return "";
  const text = node.childNodes.map(shownText).join("");
  return OWN_LINE.has(node.nodeName) ? `\n${text}\n` : text;
}

// What is written where no author is known, also in the other languages seen most.
const NOBODY = "(?:unknown|unidentified|anonymous|not (?:known|provided|given|stated)|unbekannte?r?|inconnue?|desconocid[oa]|sconosciut[oa]|onbekend|okänd)(?!\\p{L})";
const ROLE = "(?:photographer|photograph|photo|author|artist|painter|maker|creator|engraver|illustrator|publisher|source|fotograf|autor|auteur|künstler|photographe|fotógrafo)";
const NO_NAME = new RegExp(
  [
    // "Unknown photographer", "Anonymous (Netherlands)", "Unknown, Restored by ...".
    `^\\P{L}*${NOBODY}`,
    // "Photographer unknown", "Author: not known", "The artist is unknown".
    `^\\P{L}*(?:the )?${ROLE}\\P{L}*(?:(?:is|by)\\P{L}+)?${NOBODY}`,
    "^\\P{L}*(?:see (?:the )?(?:description|source|file|below)|no machine-readable author)",
    "^\\P{L}*(?:own work(?: by (?:the )?(?:original )?uploader)?|author|photographer)?\\P{L}*$",
  ].join("|"),
  "iu",
);

/** A name or credit written as markup, as one line of text. Null when there is none to use. */
export function readCredit(markup: unknown): string | null {
  if (typeof markup !== "string" || markup.length > MAX_MARKUP_CHARS) return null;
  const lines = shownText(parseFragment(markup)).split("\n").map((l) => visible(l).replace(/\s+/g, " ").trim()).filter(Boolean);
  const text = lines.reduce((all, l) => `${all}${/[,;:.]$/.test(all) ? " " : ", "}${l}`, "").slice(2);
  // A letter to the reader or an e-mail address is not a credit line.
  if (!text || text.length > MAX_CREDIT_CHARS || /\S@\S+\.\S/.test(text)) return null;
  return NO_NAME.test(text) ? null : text;
}

/** An address on one of Commons' own hosts, without the tracking Commons adds for its API callers. */
function commonsUrl(raw: unknown, host: RegExp): string | null {
  if (typeof raw !== "string" || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.protocol !== "https:" || !host.test(url.hostname)) return null;
  for (const key of [...url.searchParams.keys()]) if (key.startsWith("utm_")) url.searchParams.delete(key);
  return url.href;
}

/** The author's own wording, or our line, then the licence and its address: each once. */
function withLicence(by: string, own: boolean, licence: Licence): string {
  const plain = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");
  const has = (s: string) => own && plain(by).includes(plain(s));
  const name = licence.name === "Public domain" ? "public domain" : licence.name;
  const address = licence.url && !has(licence.url.replace(/^https:|\/$/g, "")) ? ` (${licence.url})` : "";
  return `${by}${has(name) ? "" : `, ${name}`}${address}`;
}

type Reading = { image: ReturnType<typeof picture> } | { left_out: "licence" | "credit" };

const picture = (title: string, info: ImageInfo, file: string, page: string, licence: Licence, author: string | null, custom: string | null, restrictions: string[]) => {
  // The author's own wording wins, unless it is only the name: then the title goes with it, as older licences ask.
  const own = custom !== null && custom !== author;
  const by = own ? custom : `"${title}"${author ? ` by ${author}` : ""}`;
  return {
    title,
    file_url: file,
    file_page_url: page,
    preview_url: commonsUrl(info.thumburl, /^(?:upload|thumb)\.wikimedia\.org$/),
    width: info.width ?? null,
    height: info.height ?? null,
    bytes: info.size ?? null,
    file_type: info.mime ?? null,
    licence: licence.name,
    licence_url: licence.url,
    credit_required: licence.credit_required,
    author: author ?? custom,
    credit_text: `${withLicence(by, own, licence)}, via Wikimedia Commons (${page})`,
    conditions: licence.conditions,
    other_restrictions: restrictions,
  };
};

export function readPicture(name: string, info: ImageInfo): Reading {
  const meta = (field: Field) => {
    const value = info.extmetadata?.[field]?.value;
    return typeof value === "string" ? value.trim() : "";
  };
  const file = commonsUrl(info.url, /^upload\.wikimedia\.org$/);
  const page = commonsUrl(info.descriptionurl, /^commons\.wikimedia\.org$/);
  let licence = readLicence(meta("License"), meta("LicenseShortName"), meta("LicenseUrl"));
  // Proposed for deletion usually means that the licence is in doubt.
  if (!licence || !file || !page || meta("NonFree") || meta("DeletionReason")) return { left_out: "licence" };
  if (!licence.credit_required && meta("AttributionRequired") === "true") {
    licence = { ...licence, credit_required: true, conditions: `Commons says this picture needs the credit.${licence.name === "Public domain" ? ` ${licence.conditions}` : ""}` };
  }
  const custom = readCredit(meta("Attribution"));
  const author = readCredit(meta("Artist"));
  // A wording the author asks for that cannot be given as one line is not replaced by our own.
  if (licence.credit_required && (meta("Attribution") ? !custom : !author)) return { left_out: "credit" };
  const title = visible(name.replace(/^File:/, "").replace(/\.[a-z0-9]{2,5}$/i, "")).trim();
  const restrictions = meta("Restrictions").split("|").map((r) => r.trim()).filter(Boolean);
  return { image: picture(title, info, file, page, licence, author, custom, restrictions) };
}

// ─── Input ───────────────────────────────────────────────────────────────────

function readWords(raw: unknown): string {
  const query = typeof raw === "string" ? raw.normalize("NFC").trim() : "";
  if (query.length > MAX_QUERY_CHARS) throw inputRefusal(`'query' must be at most ${MAX_QUERY_CHARS} characters.`, "query", "Send 'query' as a few words for what the picture shows, such as \"lighthouse at sunset\".");
  // Words only: "-", quotes, "~" and "insource:" are commands to the search.
  const words = query.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  if (!words) throw inputRefusal("'query' is required: words for what the picture shows.", "query", "Send 'query' as a few words for what the picture shows, such as \"lighthouse at sunset\".");
  return words;
}

registerCapability("free-image-search", async (input: CapabilityInput) => {
  const words = readWords(input.query);
  const limit = readWholeNumber(input.limit, "limit", { min: 1, max: MAX_LIMIT, fallback: DEFAULT_LIMIT, fix: `Send 'limit' as a whole number from 1 to ${MAX_LIMIT}, or leave it out for ${DEFAULT_LIMIT}.` });
  const minWidth = readWholeNumber(input.min_width, "min_width", { min: 0, max: MAX_MIN_WIDTH, fallback: 0, fix: "Send 'min_width' as a width in pixels, such as 1600, or leave it out." });

  const call = new WikimediaCall(LABEL);
  // "filew:>2000" finds 2000 and wider, says Commons' own help.
  const reply = await call.ask<SearchReply>(`https://commons.wikimedia.org/w/api.php?${new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    generator: "search",
    gsrnamespace: "6",
    gsrlimit: String(LOOKED_AT),
    gsrsearch: `${words} filetype:bitmap|drawing${minWidth > 1 ? ` filew:>${minWidth}` : ""}`,
    prop: "imageinfo",
    iiprop: "url|size|mime|extmetadata",
    iiurlwidth: String(PREVIEW_WIDTH),
    iiextmetadatalanguage: "en",
    iiextmetadatafilter: FIELDS.join("|"),
  })}`);
  // No match: the reply has no "query" at all, only its end marker.
  const pages = reply?.query?.pages ?? (reply && "batchcomplete" in reply ? [] : null);
  if (!Array.isArray(pages)) throw new UpstreamUnavailableError(LABEL, "the search reply had an unexpected shape.", { code: "unexpected_reply", retryable: false });

  const read = [...pages]
    .sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity))
    .map((p) => readPicture(p.title ?? "", p.imageinfo?.[0] ?? {}));
  const usable = read.flatMap((r) => ("image" in r ? [r.image] : []));
  const leftOut = (why: "licence" | "credit") => read.filter((r) => "left_out" in r && r.left_out === why).length;
  if (!usable.length) {
    const wide = minWidth > 1 ? ` at least ${minWidth} pixels wide` : "";
    const why = read.length === 0
      ? `'query' must be words that match pictures on Wikimedia Commons; none${wide} matched.`
      : `'query' must be words that match pictures you may reuse. None of the ${read.length}${wide} that were looked at can be offered: ${leftOut("licence")} have no licence on this tool's list, ${leftOut("credit")} need a credit and name nobody to credit.`;
    throw inputRefusal(why, "query", `Send 'query' as fewer or more common words, in English if you can${wide ? ", or a smaller 'min_width'" : ""}.`);
  }

  return {
    output: {
      images: usable.slice(0, limit),
      returned: Math.min(usable.length, limit),
      usable_found: usable.length,
      looked_at: read.length,
      left_out_licence: leftOut("licence"),
      left_out_no_credit_name: leftOut("credit"),
      note: "The licence covers copyright only, as the uploader stated it on Wikimedia Commons. People shown, trademarks and artworks can have rights of their own. Open the file page before you publish.",
      source: "Wikimedia Commons. Each picture has its own licence and author, named with it. Wikimedia does not endorse this service.",
    },
    provenance: {
      source: "Wikimedia Commons API",
      fetched_at: new Date(call.readAt).toISOString(),
      acquisition_method: "direct_api",
      attribution: "Wikimedia Commons; each picture's author and licence are in its credit_text",
    },
  };
});
