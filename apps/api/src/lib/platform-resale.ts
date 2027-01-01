/**
 * Which tools a platform may offer to its own customers (Terms, section 5).
 *
 * platform-resale.data.json holds one decision for every registered tool, and is the only place it
 * is made. The list on strale.io/platforms and `platform_resale` in the API both read it.
 * platform-resale.test.ts compares it with the manifests and the recorded source terms
 * (vendor-terms.data.json), and fails when a tool has no decision.
 *
 *   no_source      our own calculation or built-in table, or only the customer's input
 *   caller_source  reads only the page, domain or address the customer names
 *   open_terms     every source's recorded terms let its data be passed on
 *   limited        a source limits passing its data on in other products
 *   checking       a source's terms are not read, or not clear
 */
import data from "./platform-resale.data.json" with { type: "json" };

export type PlatformDecision = "no_source" | "caller_source" | "open_terms" | "limited" | "checking";
export type ListedDecision = Extract<PlatformDecision, "limited" | "checking">;

export const PLATFORM_DECISIONS = data.tools as Readonly<Record<string, PlatformDecision>>;
/** When a decision last changed, as YYYY-MM-DD. The public page shows it as the list's date. */
export const PLATFORM_LIST_DATE: string = data.as_of;

const MAY_OFFER: ReadonlySet<string> = new Set<PlatformDecision>(["no_source", "caller_source", "open_terms"]);

/** May a platform offer this tool? A tool without a decision counts as no. */
export function platformResale(slug: string): boolean {
  return Object.hasOwn(PLATFORM_DECISIONS, slug) && MAY_OFFER.has(PLATFORM_DECISIONS[slug]);
}

/** A bundled check may be offered when every step may. One without steps counts as no. */
export function bundlePlatformResale(steps: readonly string[]): boolean {
  return steps.length > 0 && steps.every(platformResale);
}

/** Why a tool is on the public list, or null when it is not. */
export function listedDecision(slug: string): ListedDecision | null {
  if (platformResale(slug)) return null;
  return Object.hasOwn(PLATFORM_DECISIONS, slug) && PLATFORM_DECISIONS[slug] === "limited" ? "limited" : "checking";
}
