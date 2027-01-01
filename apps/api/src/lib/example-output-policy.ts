/**
 * Which tools may show a stored test answer as their public example.
 *
 * GET /v1/public/ops/tests/capabilities/:slug/example-output is readable
 * without a key and serves the newest passing answer of an authored test. The
 * input is ours, but for a tool that searches or fetches, the answer is whatever
 * the source said that day: other people's texts, names and pages.
 *
 * So a tool is closed until its manifest shows that its answer cannot hold any:
 *   1. it says how the tool gets its data, and that is a way that reads nothing
 *      during the call (`data_access.acquisition_method`), and
 *   2. it says `processes_personal_data: false`.
 * A tool without a manifest, without either field, or with an acquisition
 * method added later is closed. auto-register fills both facts at startup.
 */
import { getDataAccess, type AcquisitionMethod } from "./data-access.js";

/** The answer comes from the caller's input or from a dataset shipped with the code. */
const READS_NOTHING_DURING_THE_CALL: ReadonlySet<AcquisitionMethod> = new Set(["computed", "licensed_bulk"]);

/** Closed by name, with the reason, whatever the manifest says. */
export const NO_PUBLIC_EXAMPLE_OUTPUT: Readonly<Record<string, string>> = {
  "search-and-read": "The answer holds the text of web pages that a search picks during the call.",
};

const withoutPersonalData = new Set<string>();

/** Record a manifest's `processes_personal_data`. Anything but a plain `false` counts as personal data. */
export function registerPersonalDataLabel(slug: string, label: unknown): void {
  if (label === false) withoutPersonalData.add(slug);
  else withoutPersonalData.delete(slug);
}

export const mayPublishExampleOutput = (slug: string): boolean => {
  if (Object.hasOwn(NO_PUBLIC_EXAMPLE_OUTPUT, slug)) return false;
  const method = getDataAccess(slug)?.acquisition_method;
  return method !== undefined && READS_NOTHING_DURING_THE_CALL.has(method) && withoutPersonalData.has(slug);
};
