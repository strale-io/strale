import "../../../apps/api/src/capabilities/broken-link-check.js";
import "../../../apps/api/src/capabilities/redirect-trace.js";
import { toFailure } from "../../core/failures.js";
import { runCapability } from "../../core/swaps/capability-registry.js";
import { defineTool, flag, type Row } from "../../core/tool.js";

interface Hop { url: string; status_code: number; location: string | null; latency_ms: number }
interface Trace {
  final_url: string;
  final_status_code: number;
  redirect_count: number;
  total_latency_ms: number;
  chain: Hop[];
  issues: string[];
  uses_https: boolean;
}
interface PageLinks {
  link_count: number;
  ok_count: number;
  broken_count: number;
  not_checked_count: number;
  broken_links: Array<{ url: string; anchor_text: string | null; occurrences: number; is_external: boolean; status_code: number | null; detail: string; redirects_to: string | null }>;
  not_checked_reasons: Array<{ reason: string; count: number; detail: string }>;
}

/** What the last answer means for somebody who follows the link. */
export function verdictOf(last: Hop): string {
  const { status_code: status, location } = last;
  if (status === 0) return "not_followed";
  if (status >= 200 && status < 300) return "working";
  if (status >= 300 && status < 400) return location ? "too_many_redirects" : "other";
  if (status === 404 || status === 410) return "broken";
  if ([401, 403, 407, 429].includes(status)) return "access_refused";
  return status >= 500 ? "server_error" : "other";
}

const noLinks = (note: string | null, found: number | null): Row => ({
  links_found: found, links_working: found, links_broken: found, links_not_checked: found,
  broken_links: [], links_not_checked_reasons: [], links_note: note,
});

/** The links on the page. The address itself has its answer already, so trouble here is a note and not a failure. */
async function checkLinks(url: string): Promise<Row> {
  try {
    const page = (await runCapability("broken-link-check", { url })) as unknown as PageLinks;
    return {
      links_found: page.link_count,
      links_working: page.ok_count,
      links_broken: page.broken_count,
      links_not_checked: page.not_checked_count,
      broken_links: page.broken_links.map(({ url, anchor_text, occurrences, is_external, status_code, detail, redirects_to }) =>
        ({ url, anchor_text, occurrences, is_external, status_code, detail, redirects_to })),
      links_not_checked_reasons: page.not_checked_reasons,
      links_note: null,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("none were found")) return noLinks("The page's HTML holds no links.", 0);
    if (message.includes("at least one link that can be checked")) {
      return noLinks("None of the links on this page could be checked: the sites refuse automated visits or did not answer.", null);
    }
    return noLinks(`The links on this page were not checked. ${toFailure(err).message}`, null);
  }
}

export default defineTool({
  name: "link-status-checker",
  maxAddresses: 1_000,
  concurrency: 5,
  addressTimeoutMs: 90_000,
  options: (input) => ({ checkLinks: flag(input, "check_links", true) }),
  async check(url, options) {
    const trace = (await runCapability("redirect-trace", { url, max_redirects: 15 })) as unknown as Trace;
    const last = trace.chain.at(-1)!;
    const verdict = verdictOf(last);
    return {
      verdict,
      status_code: last.status_code || null,
      final_url: trace.final_url,
      redirect_count: trace.redirect_count,
      redirects: trace.chain.slice(0, -1).map((hop) => ({ url: hop.url, status_code: hop.status_code })),
      issues: trace.issues,
      uses_https: trace.uses_https,
      response_ms: trace.total_latency_ms,
      ...(options.checkLinks && verdict === "working"
        ? await checkLinks(trace.final_url)
        : noLinks(options.checkLinks ? "The page did not open, so there were no links to check." : null, null)),
    };
  },
});
