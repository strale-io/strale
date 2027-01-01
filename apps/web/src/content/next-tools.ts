// The tools /signup suggests after the first call: one per job people come for most. Each line names
// tools for the same job, best first. The page shows the first one on sale in the live catalogue and
// leaves the line out when none is.
import type { Tool } from "../lib/site-data.ts";

export const NEXT_TOOL_LINES: readonly (readonly string[])[] = [
  ["page-speed-test", "url-health-check"],
  ["ssl-check", "header-security-check"],
  ["uk-company-data", "us-company-data", "norwegian-company-data"],
  ["translate"],
];

export function nextTools(bySlug: ReadonlyMap<string, Tool>): Tool[] {
  return NEXT_TOOL_LINES.flatMap((line) => line.map((slug) => bySlug.get(slug)).find((tool) => tool !== undefined) ?? []);
}
