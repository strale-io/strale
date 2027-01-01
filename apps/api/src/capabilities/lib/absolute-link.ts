/**
 * Absolute addresses for the links of a page or feed, and how much text may be
 * written from one. A relative link is a few characters that stand for the
 * whole address of the page, so a page of them at a long address would
 * otherwise come out hundreds of times its own size.
 */

/** A longer address is left out, never cut: half an address leads somewhere else. */
const MAX_LINK_CHARS = 2_000;

/** A page with a longer address gets no relative links. Half of the above, so that resolving a link is work that ends in text, which the budget counts, and not in one that is thrown away for its length. */
const MAX_BASE_CHARS = 1_000;

/** Twice what the largest page that is read can hold. */
const MAX_OUTPUT_CHARS = 8 * 1024 * 1024;

/** What may still be written. One budget serves every part of a document. */
export interface OutputBudget {
  left: number;
  /** Something was left out because nothing was left. */
  cut: boolean;
}
export const outputBudget = (): OutputBudget => ({ left: MAX_OUTPUT_CHARS, cut: false });

/** What links are read against, prepared once: a long address is not read again for every link. */
export interface LinkBase {
  /** For a link that starts at the root of the site. Null when it is not known. */
  origin: string | null;
  /** For any other relative link. Null when it is not known, or too long. */
  page: string | null;
  /** The page with its query, for a link to a part of it. Null as above. */
  self: string | null;
}
export const NO_BASE: LinkBase = { origin: null, page: null, self: null };

export function linkBase(address: string): LinkBase {
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol)) return NO_BASE;
  const page = url.origin + url.pathname;
  const short = (text: string) => text.length > MAX_BASE_CHARS ? null : text;
  return { origin: url.origin, page: short(page), self: short(page + url.search) };
}

/** The absolute address of a link. Null for one that leads nowhere a reader can go, is too long, or stands against a base that is not known. */
export function absoluteLink(target: string, base: LinkBase): string | null {
  const scheme = /^([a-z][a-z\d+.-]*):(\/\/)?/i.exec(target);
  if (scheme && !/^(?:https?|mailto)$/i.test(scheme[1]!)) return null;
  const isWhole = scheme !== null && (scheme[2] !== undefined || /^mailto$/i.test(scheme[1]!));
  const from = isWhole ? undefined : /^[\\/]/.test(target) ? base.origin : /^(?:#|$)/.test(target) ? base.self : base.page;
  if (from === null) return null;
  // The scheme is read again from the result: a line break inside "javascript:" hides it above.
  const url = URL.parse(target, from);
  return url && /^(?:https?|mailto):$/.test(url.protocol) && url.href.length <= MAX_LINK_CHARS ? url.href : null;
}

/** What links are read against after a page's `<base>`. One that is no web address is passed over, as in a browser. One that is too long leaves relative links without an address: a wrong one would be worse. */
export function baseFrom(target: string, base: LinkBase): LinkBase {
  const url = absoluteLink(target, base);
  if (url !== null) return linkBase(url);
  return /^https?:$/.test(URL.parse(target, base.origin ?? undefined)?.protocol ?? "") ? NO_BASE : base;
}
