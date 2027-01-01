// The tools a platform leaves out, for /platforms. The decisions come from
// apps/api/src/lib/platform-resale.data.json, which the API's `platform_resale` reads too; the page
// shows those that are on sale in this build.
import { PLATFORM_LIST_DATE, listedDecision, type ListedDecision } from "../../../api/src/lib/platform-resale.ts";
export { bundlePlatformResale } from "../../../api/src/lib/platform-resale.ts";

export const LISTED_REASONS: Record<ListedDecision, string> = {
  limited: "The source sets limits or conditions on passing its data on in other products",
  checking: "We haven’t confirmed that the source lets other products pass its data on",
};

export interface ListedTool { slug: string; name: string }

/** The listed tools in each reason's group, by name. A group with no tool is left out. */
export function platformExceptions(onSale: readonly ListedTool[]): { reason: string; tools: ListedTool[] }[] {
  return (Object.keys(LISTED_REASONS) as ListedDecision[])
    .map((decision) => ({
      reason: LISTED_REASONS[decision],
      tools: onSale
        .filter((t) => listedDecision(t.slug) === decision)
        .map(({ slug, name }) => ({ slug, name }))
        .sort((a, b) => a.name.localeCompare(b.name, "en")),
    }))
    .filter((group) => group.tools.length > 0);
}

/** "1 January 2027" */
export const LIST_DATE = new Date(`${PLATFORM_LIST_DATE}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
