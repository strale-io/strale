import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EARLIER_ACCOUNTS_LIMITED_FROM, LIMIT_LIVE_AT, LIMIT_START_SENTENCE } from "../lib/free-calls-start.js";

const BEFORE_START = Date.parse(LIMIT_LIVE_AT) - 1000;

const { compute, record } = vi.hoisted(() => ({ compute: vi.fn(), record: vi.fn() }));
vi.mock("../lib/platform-facts.js", () => ({ computePlatformFacts: compute, STATIC_FACTS: { free_tier_monthly_limit: 731 } }));
vi.mock("../lib/attribution.js", () => ({ recordDiscoveryHit: record }));
vi.mock("../lib/trial-eligibility.js", () => ({ TRIAL_CREDITS_CENTS: 731 }));
vi.mock("../lib/pricing-constants.js", async (orig) => ({ ...(await orig<typeof import("../lib/pricing-constants.js")>()), MIN_TOPUP_CENTS: 2345 }));
// The MCP card counts marketplace-listed rows itself (DEC-20260503-A); 417 rows match facts.active_visible here.
vi.mock("../db/index.js", () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: async () => Array.from({ length: 417 }, (_, i) => ({ slug: `s${i}` })) }) }) }),
}));

const facts = {
  capability_counts: { active_visible: 417, free_tier_slugs: ["test-free-a", "test-free-b"] },
  solution_count_active: 63,
  countries: { company_data_active_iso: ["SE", "US", "JP"] },
  price_floor_cents: 7,
  static: { free_tier_monthly_limit: 731 },
};
const retired = /trust layer|can trust|quality[- ]scored|\bSQS\b|independently tested|verified data/i;

beforeEach(() => {
  vi.resetModules();
  compute.mockReset().mockResolvedValue(facts);
  vi.useRealTimers();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("public agent skill", () => {
  it("serves both URLs as cached Markdown with front matter and live facts", async () => {
    const { skillRoute } = await import("./skill.js");
    for (const path of ["/SKILL.md", "/.well-known/skill.md"]) {
      const response = await skillRoute.request(path);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
      expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
      const text = await response.text();
      expect(text).toMatch(/^---\nname: strale\ndescription: >\n/);
      expect(text).toContain('Triggers on: "validate"');
      expect(text).not.toMatch(retired);
      expect(text).toContain(`${facts.static.free_tier_monthly_limit} calls per calendar month (UTC) per IP`);
      for (const value of ["417 tools", "63 bundled checks", "3 countries", "2 free-tier tools", "test-free-a", "test-free-b", "€0.07", "€7.31", "€23.45", "/v1/do", "/v1/capabilities", "/v1/suggest", "/x402/catalog"]) {
        expect(text).toContain(value);
      }
    }
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("changes all catalogue figures when facts change and handles an empty paid catalogue", async () => {
    compute.mockResolvedValue({ ...facts, capability_counts: { active_visible: 823, free_tier_slugs: [] }, solution_count_active: 91, countries: { company_data_active_iso: ["SE"] }, price_floor_cents: null });
    const { skillRoute } = await import("./skill.js");
    const text = await (await skillRoute.request("/SKILL.md")).text();
    expect(text).toContain("823 tools and 91 bundled checks");
    expect(text).toContain("1 countries");
    expect(text).toContain("0 free-tier tools: none currently listed");
    expect(text).toContain("No paid-tool price floor is currently available");
    expect(text).not.toContain("€0.07");
  });

  it("contains no digit-count or price literals in the template", () => {
    const source = readFileSync(new URL("./skill.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/\b\d+\s*\+/);
    expect(source).not.toMatch(/\b\d+\s+(?:tools|capabilities|countries|bundled checks)\b/);
    expect(source).not.toMatch(/€\s*\d/);
  });

  it("returns 503 without a good cache, then serves stale instructions during an outage", async () => {
    vi.useFakeTimers();
    compute.mockRejectedValueOnce(new Error("offline"));
    const { skillRoute } = await import("./skill.js");
    expect((await skillRoute.request("/SKILL.md")).status).toBe(503);
    const good = await (await skillRoute.request("/SKILL.md")).text();
    vi.advanceTimersByTime(6 * 60 * 1000);
    compute.mockRejectedValueOnce(new Error("offline"));
    expect(await (await skillRoute.request("/.well-known/skill.md")).text()).toBe(good);
    vi.useRealTimers();
  });
});

describe("API discovery messaging", () => {
  it("uses live coverage and adopted framing in llms.txt, welcome, catalog and MCP card", async () => {
    const { llmsTxtRoute } = await import("./llms-txt.js");
    const { welcomeRoute } = await import("./welcome.js");
    const { aiCatalogRoute } = await import("./ai-catalog.js");
    const { mcpServerCardRoute } = await import("./mcp-server-card.js");
    for (const [route, path] of [[llmsTxtRoute, "/llms.txt"], [welcomeRoute, "/"], [aiCatalogRoute, "/"], [mcpServerCardRoute, "/"]] as const) {
      const response = await route.request(path);
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).not.toMatch(retired);
      expect(text).toContain("417");
      expect(text).toMatch(/3 countries|"countries_covered":3/);
    }
    const md = await (await welcomeRoute.request("/", { headers: { Accept: "text/markdown" } })).text();
    expect(md).not.toMatch(retired);
    expect(md).toContain("417 tools");
    const llms = await (await llmsTxtRoute.request("/llms.txt")).text();
    expect(llms).toContain("test-free-a, test-free-b");
    expect(llms).toContain("https://api.strale.io/SKILL.md");
    const welcome = await (await welcomeRoute.request("/")).json();
    expect(welcome.discovery.skill).toBe("https://api.strale.io/SKILL.md");
  });

  it("recommends the current TypeScript package, not the deprecated scoped one (2026-12-21)", async () => {
    const { welcomeRoute } = await import("./welcome.js");
    const json = await (await welcomeRoute.request("/")).json();
    const md = await (await welcomeRoute.request("/", { headers: { Accept: "text/markdown" } })).text();
    expect(json.sdks.typescript.package).toBe("straleio");
    expect(json.sdks.typescript.install).toBe("npm install straleio");
    expect(JSON.stringify(json)).not.toContain("petter_lindstrom");
    expect(md).toContain("npm install straleio");
    expect(md).not.toContain("petter_lindstrom");
  });

  it("names the strale-io GitHub repository and claims no regulation in llms.txt and the MCP card (2026-12-19)", async () => {
    const { llmsTxtRoute } = await import("./llms-txt.js");
    const { mcpServerCardRoute } = await import("./mcp-server-card.js");
    const llms = await (await llmsTxtRoute.request("/llms.txt")).text();
    const cardText = await (await mcpServerCardRoute.request("/")).text();
    const card = JSON.parse(cardText);
    for (const text of [llms, cardText]) {
      expect(text).not.toContain("petterlindstrom79/strale");
      expect(text).not.toMatch(/EU AI Act/);
    }
    expect(llms).toContain("https://github.com/strale-io/strale");
    expect(card.links.source).toBe("https://github.com/strale-io/strale");
    expect(card.metadata).not.toHaveProperty("compliance");
  });

  it("removes retired framing and fixed coverage from the OpenAPI description and solution catalogue", async () => {
    const { openApiSpec } = await import("../openapi.js");
    expect(openApiSpec.info.description).not.toMatch(retired);
    expect(openApiSpec.info.description).not.toMatch(/\d+\+|\d+ countries/);
    const catalogue = readFileSync(new URL("../db/solution-catalogue.ts", import.meta.url), "utf8");
    expect(catalogue).not.toMatch(retired);
  });

  it("states the free allowance from facts in OpenAPI /v1/do and the MCP card, with no fixed slug list", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: BEFORE_START });
    vi.resetModules();
    const { openApiSpec } = await import("../openapi.js");
    const doDescription = (openApiSpec.paths["/v1/do"] as { post: { description: string } }).post.description;
    expect(doDescription).not.toMatch(/iban-validate|email-validate|dns-lookup/);
    expect(doDescription).toContain("731 calls per calendar month");
    expect(doDescription).toContain("/v1/platform/facts");
    const { mcpServerCardRoute } = await import("./mcp-server-card.js");
    const card = await (await mcpServerCardRoute.request("/")).json();
    expect(card.authentication.description).toMatch(/strale_execute on free-tier tools, within 731 calls per calendar month/);
    expect(card.authentication.description).toContain("https://api.strale.io/v1/platform/facts");
    expect(card.metadata.free_tier).toEqual({
      slugs: ["test-free-a", "test-free-b"],
      monthly_limit_per_ip: 731,
      monthly_limit_per_account: 731,
      account_limit_note: LIMIT_START_SENTENCE,
      facts_url: "https://api.strale.io/v1/platform/facts",
    });
  });

  it("states when the account limit starts, and names no such limit while its switch is off", async () => {
    const texts = async () => {
      vi.resetModules();
      const { llmsTxtRoute } = await import("./llms-txt.js");
      const { skillRoute } = await import("./skill.js");
      const { mcpServerCardRoute } = await import("./mcp-server-card.js");
      const { openApiSpec } = await import("../openapi.js");
      return [
        await (await llmsTxtRoute.request("/llms.txt")).text(),
        await (await skillRoute.request("/SKILL.md")).text(),
        await (await mcpServerCardRoute.request("/")).text(),
        JSON.stringify(openApiSpec),
      ];
    };
    vi.useFakeTimers({ toFake: ["Date"], now: BEFORE_START });
    for (const text of await texts()) expect(text).toContain(LIMIT_START_SENTENCE);
    // From the start on, nothing names it as still to come, and the allowance stays stated.
    vi.setSystemTime(Date.parse(EARLIER_ACCOUNTS_LIMITED_FROM));
    for (const text of await texts()) {
      expect(text).not.toMatch(/limit (for accounts )?starts|not counted or charged|account_limit_note/i);
      expect(text).toMatch(/per account|per_account/);
    }
    vi.setSystemTime(BEFORE_START);
    vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", "off");
    for (const text of await texts()) {
      expect(text).toContain("With an API key, free tools are free without a monthly limit.");
      expect(text).not.toMatch(/allowance is per account|\(UTC\) per account|free per account|per_account|account's free calls|used up|limit (for accounts )?starts|2027/i);
    }
  });

  it("lists the scoped MCP servers with a use-when line in llms.txt and the MCP card", async () => {
    const ids = ["company-check", "eu-vat-check", "web-reader"];
    const { llmsTxtRoute } = await import("./llms-txt.js");
    const llms = await (await llmsTxtRoute.request("/llms.txt")).text();
    for (const id of ids) {
      expect(llms).toMatch(new RegExp(`https://api\\.strale\\.io/mcp/${id}\\?src=llms-txt\\n  Use when `));
    }
    expect(llms).not.toContain("Free tool: strale_search works without auth");
    const { mcpServerCardRoute } = await import("./mcp-server-card.js");
    const card = await (await mcpServerCardRoute.request("/")).json();
    expect(card.scoped_servers.map((s: { url: string }) => s.url)).toEqual(
      ids.map((id) => `https://api.strale.io/mcp/${id}?src=mcp-card`),
    );
    for (const server of card.scoped_servers) expect(server.use_when).toMatch(/^Use when /);
  });
});

describe("the changelog the API advertises", () => {
  it("is the list of price changes, everywhere it is linked", async () => {
    const { welcomeRoute } = await import("./welcome.js");
    const url = "https://strale.io/pricing#price-changes";
    const welcome = await (await welcomeRoute.request("/")).json();
    expect(welcome.links.changelog).toBe(url);
    expect(welcome.documentation.changelog).toBe(url);
    expect((await (await welcomeRoute.request("/status")).json()).changelog).toBe(url);
    expect((await welcomeRoute.request("/changelog")).headers.get("location")).toBe(url);
  });
});
