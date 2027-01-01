import "../../../apps/api/src/capabilities/accessibility-audit.js";
import "../../../apps/api/src/capabilities/header-security-check.js";
import "../../../apps/api/src/capabilities/robots-txt-parse.js";
import "../../../apps/api/src/capabilities/seo-audit.js";
import { bodyHasMoreTextThan } from "../../../apps/api/src/capabilities/lib/stripped-text-length.js";
import { readCertificate, type Certificate } from "../../core/certificate.js";
import { Failure } from "../../core/failures.js";
import { runCapability } from "../../core/swaps/capability-registry.js";
import { forgetPage, readPage } from "../../core/swaps/page-reader.js";
import { defineTool, type Row } from "../../core/tool.js";

type Priority = "high" | "medium" | "low";
export interface Issue { area: "search" | "accessibility" | "security" | "certificate" | "response"; priority: Priority; issue: string; fix: string }

interface Search { overall_score: number; checks: Record<string, Record<string, unknown>>; prioritized_fixes: Array<{ priority: Priority; issue: string; fix: string }> }
interface Violation { severity: "critical" | "medium" | "low"; rule: string; description: string; fix: string }
interface Accessibility { violations: Violation[]; passes: string[] }
interface Headers { score: number; grade: string; present: Array<{ header: string; value: string }>; missing: Array<{ header: string; severity: Priority; recommendation: string }> }
interface Robots { exists: boolean; blocks_all_crawlers?: boolean; sitemaps?: string[] }

const SLOW_MS = 2_000;
const CERTIFICATE_WARNING_DAYS = 14;
/** Fewer characters of text than this, on a page with scripts, is an empty frame that a browser fills in. */
const LITTLE_TEXT = 200;
const POINTS_LOST = { no_https: 20, certificate_ends_soon: 10, slow: 10 };

/**
 * The shared check takes any light colour in a style, a background's too, for
 * light text. Colour contrast needs a browser to judge, so it is left out.
 */
export function judgeAccessibility({ violations, passes }: Accessibility) {
  const counted = violations.filter(({ rule }) => !rule.startsWith("WCAG 1.4.3"));
  const lost = { critical: 20, medium: 10, low: 5 };
  return { score: Math.max(0, 100 - counted.reduce((sum, { severity }) => sum + lost[severity], 0)), violations: counted, passes };
}

export interface Parts {
  https: boolean;
  search: Pick<Search, "overall_score" | "prioritized_fixes">;
  accessibility: { score: number; violations: Violation[] };
  headers: Pick<Headers, "score" | "missing"> | null;
  certificate: Pick<Certificate, "days_left"> | null;
  responseMs: number;
}

/** The average of the three part scores, less the points named in the tool's README. */
export function overall({ https, search, accessibility, headers, certificate, responseMs }: Parts): { score: number; issues: Issue[] } {
  const scores = [search.overall_score, accessibility.score, ...(headers ? [headers.score] : [])];
  let score = scores.reduce((sum, part) => sum + part, 0) / scores.length;
  const issues: Issue[] = [];
  const lose = (points: number, issue: Issue) => { score -= points; issues.push(issue); };

  if (!https) lose(POINTS_LOST.no_https, { area: "security", priority: "high", issue: "The page is served without HTTPS", fix: "Get a certificate and redirect every http address to https" });
  if (certificate && certificate.days_left <= CERTIFICATE_WARNING_DAYS) {
    lose(POINTS_LOST.certificate_ends_soon, { area: "certificate", priority: "high", issue: `The certificate ends in ${certificate.days_left} days`, fix: "Renew it, and check that automatic renewal works" });
  }
  if (responseMs > SLOW_MS) lose(POINTS_LOST.slow, { area: "response", priority: "medium", issue: `The server took ${responseMs} ms to answer`, fix: "Cache the page or look for slow work on the server" });

  // Both parts look at the main heading and at alt texts; each is listed once.
  const noHeading = search.prioritized_fixes.some(({ issue }) => issue === "Missing H1");
  const noAlt = accessibility.violations.some(({ rule }) => rule.startsWith("WCAG 1.1.1"));
  for (const { priority, issue, fix } of search.prioritized_fixes) {
    if (!(noAlt && issue === "Images missing alt text")) issues.push({ area: "search", priority, issue, fix });
  }
  for (const { severity, rule, description, fix } of accessibility.violations) {
    if (noHeading && rule.endsWith("Page Structure")) continue;
    issues.push({ area: "accessibility", priority: severity === "critical" ? "high" : severity, issue: description, fix });
  }
  for (const { header, severity, recommendation } of headers?.missing ?? []) {
    issues.push({ area: "security", priority: severity, issue: `Header missing: ${header}`, fix: recommendation });
  }
  const order: Priority[] = ["high", "medium", "low"];
  issues.sort((a, b) => order.indexOf(a.priority) - order.indexOf(b.priority));
  return { score: Math.max(0, Math.round(score)), issues };
}

/** The shared checks read robots.txt from the standard port, so a page on another one would get another site's answer. */
function onStandardPort(url: string): string {
  if (new URL(url).port) throw new Failure("unsupported_port");
  return url;
}

async function check(asked: string): Promise<Row> {
  const page = await readPage(onStandardPort(asked));
  const url = onStandardPort(page.finalUrl);
  const { protocol, hostname } = new URL(url);
  const https = protocol === "https:";
  const notChecked: string[] = [];
  /** A part that the site does not let us check is left out, and named. */
  const part = async <T>(name: string, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work();
    } catch {
      // degraded-ok: the row names the part in not_checked, and its score is not counted.
      notChecked.push(name);
      return null;
    }
  };
  const run = async <T>(slug: string) => (await runCapability(slug, { url })) as unknown as T;

  const [search, found, headers, robots, certificate] = await Promise.all([
    run<Search>("seo-audit"),
    run<Accessibility>("accessibility-audit"),
    part("security_headers", () => run<Headers>("header-security-check")),
    part("robots_txt", () => run<Robots>("robots-txt-parse")),
    https ? part("certificate", () => readCertificate(hostname)) : null,
  ]);
  const accessibility = judgeAccessibility(found);
  const { score, issues } = overall({ https, search, accessibility, headers, certificate, responseMs: page.responseMs });
  const { title, meta_description, h1, images, canonical, open_graph, schema_org, links } = search.checks;

  return {
    final_url: url,
    overall_score: score,
    search_score: search.overall_score,
    accessibility_score: accessibility.score,
    security_headers_score: headers?.score ?? null,
    issue_count: issues.length,
    issues,
    search: {
      title: title?.value ?? null,
      title_length: title?.length ?? 0,
      meta_description: meta_description?.value ?? null,
      meta_description_length: meta_description?.length ?? 0,
      h1_count: h1?.count ?? 0,
      images: images?.total ?? 0,
      images_without_alt: images?.without_alt ?? 0,
      canonical: canonical?.url ?? null,
      open_graph_complete: open_graph?.complete ?? false,
      structured_data: schema_org?.present ?? false,
      internal_links: links?.internal ?? 0,
      external_links: links?.external ?? 0,
    },
    accessibility: {
      problems: accessibility.violations.map(({ rule, description }) => ({ rule, description })),
      passed: accessibility.passes,
    },
    security_headers: headers && {
      grade: headers.grade,
      present: headers.present.map(({ header, value }) => ({ header, value })),
      missing: headers.missing.map(({ header }) => header),
    },
    certificate: certificate && { ...certificate, problem: undefined },
    robots_txt: robots && { exists: robots.exists, blocks_all_crawlers: robots.blocks_all_crawlers ?? false, sitemaps: robots.sitemaps ?? [] },
    response: { status_code: page.status, response_ms: page.responseMs, html_bytes: page.bytes, redirects: page.redirects, https },
    needs_javascript: /<script/i.test(page.html) && !bodyHasMoreTextThan(page.html, LITTLE_TEXT),
    not_checked: notChecked,
  };
}

export default defineTool({
  name: "website-health-audit",
  maxAddresses: 1_000,
  concurrency: 5,
  addressTimeoutMs: 60_000,
  options: () => null,
  check: (url) => check(url).finally(() => forgetPage(url)),
});
