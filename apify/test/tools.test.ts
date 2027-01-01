/** The tools on the web site in site.ts: what they refuse, and the shape of what they return. */
import { Ajv } from "ajv";
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { __resetRobotsCacheForTests } from "../../apps/api/src/lib/robots-txt.js";
import type { Row, Tool } from "../core/tool.js";
import links, { verdictOf } from "../tools/link-status-checker/tool.js";
import speed from "../tools/page-speed-audit/tool.js";
import tech from "../tools/tech-stack-detector/tool.js";
import markdown, { completeAddresses } from "../tools/web-page-to-markdown/tool.js";
import health, { judgeAccessibility, overall } from "../tools/website-health-audit/tool.js";
import { byAddress, run } from "./fake.js";
import { requests } from "./site.js";

vi.mock("../../apps/api/src/capabilities/lib/readability-convert.js", async (original) => ({
  ...(await original<object>()),
  htmlToCleanMarkdown: async (...args: [string, string]) => (await import("./convert.js")).convertHere(...args),
}));

const named = (tools: Array<Tool<any>>) => tools.map((tool) => [tool.name, tool] as const);

function expectRowsToFit(name: string, rows: Row[]): void {
  const file = new URL(`../tools/${name}/.actor/dataset_schema.json`, import.meta.url);
  const schema = { ...JSON.parse(readFileSync(file, "utf8")).fields, additionalProperties: false };
  const ajv = new Ajv({ strict: false });
  for (const row of rows) expect(ajv.validate(schema, row), `${row.input_url}: ${ajv.errorsText()}`).toBe(true);
}

beforeEach(() => __resetRobotsCacheForTests());

describe.each(named([links, speed, tech, markdown, health]))("%s", (name, tool) => {
  it("opens no private address and no site on the blocklist, and is not paid for them", async () => {
    const refused = {
      "http://127.0.0.1/": "not_public_address",
      "http://[::1]/": "not_public_address",
      "http://169.254.169.254/latest/meta-data/": "not_public_address",
      "https://inside.example/": "not_public_address",
      "https://www.linkedin.com/in/x": "site_not_allowed",
      "https://gone.example/": "host_not_found",
      "https://expired.example/": "certificate_error",
      localhost: "invalid_address",
      "https://user:secret@shop.example/": "invalid_address",
      "ftp://shop.example/": "invalid_address",
    };
    const { rows, paid } = await run(tool, { urls: Object.keys(refused) });
    expect(Object.fromEntries(rows.map((row) => [row.input_url, row.error_code]))).toEqual(refused);
    expect(paid).toEqual([]);
    expect(requests.filter(({ url }) => /127\.0|::1|169\.254|inside|linkedin|localhost/.test(url))).toEqual([]);
    expectRowsToFit(name, rows);
  });
});

// The link checker asks a listed address only for its status, so robots.txt is not asked first.
describe.each(named([speed, tech, markdown, health]))("%s", (_name, tool) => {
  it("follows robots.txt, stops at blocks and says who it is", async () => {
    const { rows, paid } = await run(tool, { urls: ["https://closed.example/", "https://shop.example/private/x", "https://shop.example/login", "https://shop.example/check"] });
    expect(byAddress(rows)).toMatchObject({
      "https://closed.example/": { error_code: "blocked_by_robots_txt" },
      "https://shop.example/private/x": { error_code: "blocked_by_robots_txt" },
      "https://shop.example/login": { error_code: "site_refused" },
      "https://shop.example/check": { error_code: "bot_check_page" },
    });
    expect(paid).toEqual([]);
    expect(requests.filter(({ url }) => /private|closed\.example\/$/.test(url))).toEqual([]);
    expect(requests.every(({ userAgent }) => userAgent.includes("StraleBot/"))).toBe(true);
  });
});

describe.each(named([tech, markdown, health]))("%s", (name, tool) => {
  it("judges every redirect, and refuses what is no web page or too large", async () => {
    const refused = {
      "https://shop.example/inside": "not_public_address",
      "https://shop.example/social": "site_not_allowed",
      "https://shop.example/loop": "too_many_redirects",
      "https://shop.example/missing": "not_found",
      "https://shop.example/error": "http_error",
      "https://shop.example/file.pdf": "not_a_web_page",
      "https://shop.example/huge": "too_large",
    };
    const { rows, paid } = await run(tool, { urls: Object.keys(refused) });
    expect(Object.fromEntries(rows.map((row) => [row.input_url, row.error_code]))).toEqual(refused);
    expect(paid).toEqual([]);
    expect(requests.filter(({ url }) => /169\.254|linkedin/.test(url))).toEqual([]);
  });

  it("returns rows that fit its table and say nothing of our API", async () => {
    const { rows } = await run(tool, { urls: ["https://shop.example/", "https://shop.example/old"] });
    expect(byAddress(rows)).toMatchObject({
      "https://shop.example/": { status: "ok", final_url: "https://shop.example/" },
      "https://shop.example/old": { status: "ok", final_url: "https://shop.example/new" },
    });
    expectRowsToFit(name, rows);
    expect(JSON.stringify(rows)).not.toMatch(/strale|credit|api key/i);
  });
});

describe.each(named([tech, markdown]))("%s", (_name, tool) => {
  it("says that nobody answers, not that robots.txt could not be read", async () => {
    const { rows } = await run(tool, { urls: ["http://shop.example:81/", "https://expired.example/"] });
    expect(byAddress(rows)).toMatchObject({
      "http://shop.example:81/": { error_code: "no_connection" },
      "https://expired.example/": { error_code: "certificate_error" },
    });
  });
});

describe("link-status-checker", () => {
  it("shows the redirects and the broken links of a page", async () => {
    const { rows } = await run(links, { urls: ["/", "/old", "/missing", "/login", "/social", "/loop", "/inside"].map((path) => `https://shop.example${path}`) });
    const row = (path: string) => byAddress(rows)[`https://shop.example${path}`]!;
    expect(row("/")).toMatchObject({ verdict: "working", links_found: 4, links_working: 1, links_broken: 2, links_not_checked: 1 });
    expect((row("/").broken_links as Row[]).map(({ url }) => url).sort()).toEqual(["https://gone.example/", "https://shop.example/missing"]);
    expect(row("/old")).toMatchObject({ verdict: "working", redirect_count: 1, final_url: "https://shop.example/new", redirects: [{ url: "https://shop.example/old", status_code: 301 }] });
    expect(row("/missing")).toMatchObject({ status: "ok", verdict: "broken", status_code: 404 });
    expect(row("/login")).toMatchObject({ verdict: "access_refused" });
    expect(row("/social")).toMatchObject({ verdict: "not_followed" });
    expect(row("/loop")).toMatchObject({ verdict: "too_many_redirects" });
    expect(row("/inside")).toMatchObject({ status: "failed", error_code: "not_public_address" });
    expect(requests.filter(({ url }) => /169\.254|linkedin|private/.test(url))).toEqual([]);
    expect(requests.every(({ userAgent }) => userAgent.includes("StraleBot/"))).toBe(true);
    expectRowsToFit("link-status-checker", rows);
  });

  it("leaves the links alone when asked to", async () => {
    const { rows } = await run(links, { urls: ["https://shop.example/"], check_links: false });
    expect(rows[0]).toMatchObject({ verdict: "working", links_found: null, links_note: null });
    expect(requests).toHaveLength(1);
  });

  it("names each kind of answer", () => {
    const verdict = (status_code: number, location: string | null = null) => verdictOf({ url: "", status_code, location, latency_ms: 1 });
    expect([200, 404, 410, 401, 429, 503, 418, 0].map((status) => verdict(status))).toEqual(["working", "broken", "broken", "access_refused", "access_refused", "server_error", "other", "not_followed"]);
    expect([verdict(302, "/x"), verdict(304)]).toEqual(["too_many_redirects", "other"]);
  });
});

describe("website-health-audit", () => {
  const parts = { https: true, search: { overall_score: 80, prioritized_fixes: [] }, accessibility: { score: 90, violations: [] }, headers: { score: 70, missing: [] }, certificate: { days_left: 300 }, responseMs: 100 };

  it("scores a page as its README says", () => {
    expect(overall(parts)).toEqual({ score: 80, issues: [] });
    expect(overall({ ...parts, https: false }).score).toBe(60);
    expect(overall({ ...parts, certificate: { days_left: 14 } }).score).toBe(70);
    expect(overall({ ...parts, responseMs: 2_001 }).score).toBe(70);
    expect(overall({ ...parts, headers: null }).score).toBe(85);
  });

  it("leaves out colour contrast, which cannot be read from the HTML", () => {
    const contrast = { severity: "medium" as const, rule: "WCAG 1.4.3 - Contrast", description: "", fix: "" };
    expect(judgeAccessibility({ violations: [contrast], passes: [] })).toMatchObject({ score: 100, violations: [] });
  });

  it("says when a page needs JavaScript", async () => {
    const { rows } = await run(health, { urls: ["https://shop.example/app", "https://shop.example/"] });
    expect(byAddress(rows)).toMatchObject({ "https://shop.example/app": { needs_javascript: true }, "https://shop.example/": { needs_javascript: false } });
  });

  it("checks only the standard ports, as its robots.txt check does", async () => {
    const { rows } = await run(health, { urls: ["https://shop.example:8443/"] });
    expect(rows[0]).toMatchObject({ error_code: "unsupported_port" });
    expect(requests).toEqual([]);
  });
});

describe("web-page-to-markdown", () => {
  it("returns the text, and refuses a page that has none", async () => {
    const { rows } = await run(markdown, { urls: ["https://shop.example/", "https://shop.example/app"] });
    expect(byAddress(rows)["https://shop.example/"]).toMatchObject({ title: "Harbour Shop: boat gear for small sailing boats", markdown: expect.stringContaining("Ropes, sails and deck fittings") });
    expect(byAddress(rows)["https://shop.example/app"]).toMatchObject({ error_code: "no_readable_text" });
  });

  it("completes links and pictures, but not in code", () => {
    expect(completeAddresses("[a](/x) ![b](y.png) [c](https://o.example/) [d](mailto:a@b.example)\n\n```\n[f](/x)\n```\n", "https://shop.example/p/")).toBe(
      "[a](https://shop.example/x) ![b](https://shop.example/p/y.png) [c](https://o.example/) [d](mailto:a@b.example)\n\n```\n[f](/x)\n```\n",
    );
  });
});
