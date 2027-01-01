import { MAX_URL_CHARS, toFetchUrl } from "../../apps/api/src/lib/target-input.js";
import { InputError, type Row } from "./tool.js";

export interface Address {
  /** As it was typed, so a row can be matched to the list it came from. */
  input: string;
  /** What is opened, or null when the text is not a web address. */
  url: string | null;
}

/** The list from the input form: blanks dropped, and each address once. */
export function readAddresses(input: Row, most: number): Address[] {
  const list = input.urls;
  if (!Array.isArray(list)) throw new InputError('"urls" must be a list of web addresses.');
  const seen = new Set<string>();
  const addresses: Address[] = [];
  for (const entry of list) {
    // The form sends text; a list pasted from another tool may hold { "url": … } objects.
    const raw = typeof entry === "string" ? entry : (entry as { url?: unknown } | null)?.url;
    if (typeof raw !== "string") throw new InputError('"urls" must be a list of web addresses, each one a text.');
    const typed = raw.trim();
    if (!typed) continue;
    const url = toWebAddress(typed);
    const key = url ?? typed;
    if (seen.has(key)) continue;
    seen.add(key);
    addresses.push({ input: typed.slice(0, 2_000), url });
  }
  if (addresses.length === 0) throw new InputError('"urls" is empty. Add at least one web address.');
  if (addresses.length > most) {
    throw new InputError(`"urls" holds ${addresses.length} different addresses. One run takes at most ${most}; split the list over several runs.`);
  }
  return addresses;
}

/** A complete http or https address without its fragment, or null. `example.com` becomes `https://example.com/`. */
function toWebAddress(typed: string): string | null {
  if (typed.length > MAX_URL_CHARS || /\s/.test(typed)) return null;
  const url = URL.parse(toFetchUrl(typed));
  if (!url || !/^https?:$/.test(url.protocol) || !url.hostname) return null;
  // A name without a dot is a machine on a local network, or a typing error.
  if (!url.hostname.includes(".") && !url.hostname.startsWith("[")) return null;
  // An address with a login in it is not a public page.
  if (url.username || url.password) return null;
  url.hash = "";
  return url.href;
}
