/**
 * adverse-media-check: which way a name is searched, and how two searches
 * become one answer (2026-12-23).
 *
 * It used to pick the vendor's person or company search with its own list of
 * suffixes, matched anywhere in the name and in any case. "JURONG PORT LIMITED"
 * was searched only as a person and "Maria da Silva" only as a company, and
 * nothing in the answer said so. It now uses the routing of sanctions-check.
 *
 * Every vendor reply is stubbed; no test makes a live call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { snapshotCallCost, withCallCost } from "../lib/call-cost.js";
import "./adverse-media-check.js";
import "./sanctions-check.js";

type Article = { id?: string; headline: string; source_link: string | null; timestamp: string; language: string; body: string };
type Exposure = { hits: number; articles?: Article[] };
type Media = { total_hits: number; news_exposures: Record<string, Exposure> };
type Reply = Media | { broken: unknown } | number | "timeout" | "reset";

const EMPTY: Media = { total_hits: 0, news_exposures: { financial_crime: { hits: 0, articles: [] }, regulatory: { hits: 0, articles: [] } } };

let day = 0;
function article(link: string | null, over: Partial<Article> = {}): Article {
  day += 1;
  return {
    headline: `Story ${link}`, source_link: link, language: "en", body: "<p>text</p>",
    timestamp: new Date(Date.UTC(2026, 0, 1) + day * 86_400_000).toISOString(), ...over,
  };
}
function media(news: Record<string, { hits?: number; articles: Article[] }>, uncategorised = 0): Media {
  const news_exposures = Object.fromEntries(
    Object.entries(news).map(([k, v]) => [k, { hits: v.hits ?? v.articles.length, articles: v.articles }]),
  );
  return { total_hits: Object.values(news_exposures).reduce((n, e) => n + e.hits, 0) + uncategorised, news_exposures };
}
const links = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => article(`https://news.example/${prefix}${i}`));

let sent: string[] = [];
const sides = () => sent.filter((s) => s !== "web");
/** person / company: the vendor's replies to the 1st, 2nd ... search of that kind; the last one repeats. */
function vendor(replies: { person?: Reply[]; company?: Reply[]; web?: unknown[] | number }) {
  sent = [];
  const seen = { person: 0, company: 0 };
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.includes("serper.dev")) {
      sent.push("web");
      return typeof replies.web === "number" ? new Response("", { status: replies.web }) : Response.json({ organic: replies.web ?? [] });
    }
    const side = url.includes("checkEntity") ? "company" : "person";
    sent.push(side);
    const list = replies[side] ?? [EMPTY];
    const reply = list[Math.min(seen[side]++, list.length - 1)];
    if (reply === "reset") throw new TypeError("fetch failed");
    if (reply === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (typeof reply === "number") return new Response("", { status: reply });
    return Response.json("broken" in reply ? reply.broken : reply);
  }));
}

type Outcome = { output?: Record<string, any>; error?: Error };
/** The tool as a customer rail runs it: the real executor inside the rail's retry. */
async function sell(input: Record<string, unknown>, slug = "adverse-media-check"): Promise<Outcome> {
  let outcome: Outcome | undefined;
  void executeWithTransientRetry(getExecutor(slug)!, input, { slug, capabilityType: "stable_api" }).then(
    (r) => { outcome = { output: r.output as Record<string, any> }; },
    (error: Error) => { outcome = { error }; },
  );
  while (!outcome) await vi.advanceTimersByTimeAsync(250);
  await vi.advanceTimersByTimeAsync(10_000);
  return outcome;
}

beforeEach(() => {
  day = 0;
  vi.stubEnv("DILISENSE_API_KEY", "test-dilisense");
  vi.stubEnv("SERPER_API_KEY", "test-serper");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// Invented names, and companies large enough to be public knowledge.
const COMPANY_ONLY = [
  "Volvo Cars AB", "Siemens GmbH", "Tesco Stores Limited", "Rolls-Royce Holdings plc", "Vodafone Group Plc",
  "Infosys Technologies Private Limited", "Tata Consultancy Services Limited", "Singapore Airlines Limited",
  "Google Asia Pacific Pte. Ltd.", "Shell Eastern Trading Pte Ltd", "Microsoft Corporation", "Amazon.com, Inc.",
  "Alphabet Inc.", "Goldman Sachs & Co. LLC", "Deloitte LLP", "Novo Nordisk A/S", "Gazprom Neft PJSC",
  "Nokia Solutions Oy", "Assicurazioni Generali S.p.A.", "Koninklijke Philips N.V.", "Petronas Dagangan Bhd",
];
const BOTH_COMPANIES = [
  "JURONG PORT LIMITED", "TESCO PLC", "SINGAPORE AIRLINES LIMITED", "INFOSYS PRIVATE LIMITED", "MICROSOFT CORPORATION",
  "BP p.l.c.", "Guinness Unlimited Company", "Ryanair DAC", "Irish Water CLG", "Blackstone Limited Partnership",
  "Volkswagen do Brasil Ltda", "Samsung Electronics Magyar Kft", "Allegro Sp. z o.o.", "Orlen Sp. z o.o.", "Rosneft",
  "Deutsche Bank", "Spotify AB", "Repsol SA", "Repsol S.A.", "Heineken N.V.", "Jurong Port LIMITED", "Tesco Stores Limited (UK)",
];
const PEOPLE = [
  "Maria da Silva", "Lars Ab", "Anna Co", "Maria DA SILVA", "MARIA DA SILVA", "Paulo DA COSTA", "Ahmad AS-SAYED",
  "Lee AG", "Kim SE", "Hiroshi ASA", "Peter SIA", "Jan SAS", "Anand S.A.", "Rao N.V.", "Nair K.K", "Test Person",
  "Jean de la Co", "Inga Bv", "O'BRIEN SEAN", "王小明",
];

describe("which way a name is searched", () => {
  it("covers about sixty names", () => {
    expect(new Set([...COMPANY_ONLY, ...BOTH_COMPANIES, ...PEOPLE]).size).toBeGreaterThanOrEqual(60);
  });

  it.each(COMPANY_ONLY)("%s: a written legal form, searched as a company", async (name) => {
    vendor({});
    const { output } = await sell({ name });
    expect(sides()).toEqual(["company"]);
    expect(output).toMatchObject({ source: "dilisense", screened_as: ["company"] });
  });

  it.each([...BOTH_COMPANIES, ...PEOPLE])("%s: could be either, searched both ways", async (name) => {
    vendor({});
    const { output } = await sell({ name });
    expect(sides()).toEqual(["person", "company"]);
    expect(output).toMatchObject({ source: "dilisense", screened_as: ["person", "company"] });
  });

  it("never searches only people unless the caller asks, and sends a name the same way as sanctions-check", async () => {
    for (const name of [...COMPANY_ONLY, ...BOTH_COMPANIES, ...PEOPLE]) {
      vendor({});
      const media = (await sell({ name })).output!;
      expect(media.screened_as, name).toContain("company");
      expect(media.screened_as, name).toEqual(sides());
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ found_records: [] })));
      expect((await sell({ name }, "sanctions-check")).output!.screened_as, name).toEqual(media.screened_as);
    }
  });

  it.each([
    ["person", ["person"]], ["Individual", ["person"]], ["natural_person", ["person"]],
    ["company", ["company"]], [" ORGANISATION ", ["company"]],
    ["both", ["person", "company"]], ["Any", ["person", "company"]],
    ["", ["company"]], [null, ["company"]],
  ])("entity_type %j decides", async (entity_type, expected) => {
    vendor({});
    const { output } = await sell({ name: "Volvo Cars AB", entity_type });
    expect(output!.screened_as).toEqual(expected);
    expect(sides()).toEqual(expected);
  });

  it("refuses an entity_type it does not know, before any search, in the words of sanctions-check", async () => {
    vendor({});
    const { error } = await sell({ name: "Rosneft", entity_type: "vessel" });
    expect(isCapabilityRefusal(error)).toBe(true);
    expect(error!.message).toBe(`'entity_type' must be "person", "company" or "both".`);
    expect(sent).toEqual([]);
    expect((await sell({ name: "Rosneft", entity_type: "vessel" }, "sanctions-check")).error!.message).toBe(error!.message);
  });
});

describe("two searches, one answer", () => {
  const name = "JURONG PORT LIMITED";

  it("reports coverage that only the company search finds", async () => {
    vendor({ company: [media({ financial_crime: { articles: links("c", 2) } })] });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 2, risk_level: "medium", categories: { financial_crime: 2 }, categories_found: ["financial_crime"] });
    expect(output!.top_articles.every((a: any) => a.matched_as.join() === "company")).toBe(true);
  });

  it("counts an article both searches list once, and says who found it", async () => {
    const shared = article("https://news.example/shared");
    vendor({
      person: [media({ financial_crime: { articles: [shared, article("https://news.example/p")] } })],
      company: [media({ financial_crime: { articles: [{ ...shared, source_link: "https://news.example/shared#top" }, article("https://news.example/c")] } })],
    });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 3, categories: { financial_crime: 3 }, hit_counts_may_include_duplicates: false });
    expect(output!.top_articles.map((a: any) => [a.source_link, a.matched_as])).toEqual([
      ["https://news.example/c", ["company"]],
      ["https://news.example/p", ["person"]],
      ["https://news.example/shared", ["person", "company"]],
    ]);
  });

  it("does not reach the top risk level by counting six articles twice", async () => {
    const six = links("s", 6);
    vendor({ person: [media({ terrorism: { articles: six } })], company: [media({ terrorism: { articles: six } })] });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 6, risk_level: "medium", hit_counts_may_include_duplicates: false });
  });

  it("does reach it with ten different articles over the two searches", async () => {
    vendor({ person: [media({ terrorism: { articles: links("p", 5) } })], company: [media({ terrorism: { articles: links("c", 5) } })] });
    expect((await sell({ name })).output).toMatchObject({ total_hits: 10, risk_level: "high" });
  });

  it("past the ten listed articles, takes off what it can see and says the count may hold duplicates", async () => {
    const ten = links("s", 10);
    vendor({
      person: [media({ regulatory: { hits: 40, articles: ten } })],
      company: [media({ regulatory: { hits: 25, articles: [...ten.slice(0, 3), ...links("c", 7)] } })],
    });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 62, categories: { regulatory: 62 }, hit_counts_may_include_duplicates: true, risk_level: "low" });
    expect(output!.top_articles).toHaveLength(10);
  });

  it("a long count on one side only is not in doubt", async () => {
    vendor({ company: [media({ regulatory: { hits: 40, articles: links("c", 10) } })] });
    expect((await sell({ name })).output).toMatchObject({ total_hits: 40, hit_counts_may_include_duplicates: false });
  });

  it("matches the vendor counts outside every category stay in the total, and are in doubt when both sides have them", async () => {
    vendor({ person: [media({ regulatory: { articles: links("p", 1) } }, 100)], company: [media({ regulatory: { articles: links("c", 1) } }, 50)] });
    expect((await sell({ name })).output).toMatchObject({ total_hits: 152, categories: { regulatory: 2 }, hit_counts_may_include_duplicates: true });
  });

  it("matches articles without a link by the vendor's id, and never merges two that have neither", async () => {
    const byId = article(null, { id: "1:2" });
    vendor({
      person: [media({ regulatory: { articles: [byId, article(null)] } })],
      company: [media({ regulatory: { articles: [byId, article(null)] } })],
    });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 3, hit_counts_may_include_duplicates: true });
    expect(output!.top_articles).toHaveLength(3);
  });

  it("lists an article found in two categories once, under the severe one", async () => {
    const both = article("https://news.example/x");
    vendor({ company: [media({ regulatory: { articles: [both] }, financial_crime: { articles: [both] } })] });
    const { output } = await sell({ name });
    expect(output!.top_articles).toHaveLength(1);
    expect(output!.top_articles[0].category).toBe("financial_crime");
    expect(output!.categories).toEqual({ regulatory: 1, financial_crime: 1 });
  });

  it("one search keeps the vendor's own counts", async () => {
    vendor({ company: [media({ regulatory: { hits: 4, articles: links("c", 4) } }, 715)] });
    expect((await sell({ name: "Volvo Cars AB" })).output).toMatchObject({
      total_hits: 719, categories: { regulatory: 4 }, hit_counts_may_include_duplicates: false, screened_as: ["company"],
    });
  });
});

describe("when one of the two searches fails", () => {
  const name = "JURONG PORT LIMITED";
  const web = [{ title: "Port operator fined", link: "https://news.example/w", snippet: "penalty" }];

  it.each<Reply>([429, 500, 503, "reset"])("%s once: only that search is repeated, and the answer is whole", async (failure) => {
    vendor({ company: [failure, media({ financial_crime: { articles: links("c", 1) } })], web });
    const { output } = await sell({ name });
    expect(sent).toEqual(["person", "company", "company"]);
    expect(output).toMatchObject({ source: "dilisense", total_hits: 1, screened_as: ["person", "company"] });
  });

  it.each<["person" | "company", Reply]>([
    ["person", 503], ["company", 503], ["person", "timeout"], ["company", "timeout"], ["company", { broken: { total_hits: 0 } }],
    ["company", { broken: { total_hits: 1, news_exposures: { regulatory: {} } } }], ["person", { broken: null }],
  ])("%s search fails for good (%j), the other found nothing: the whole answer is the fallback's", async (side, failure) => {
    vendor({ [side]: [failure], web });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ source: "serper", fallback_reason: "dilisense_unavailable", total_hits: 1, screened_as: ["person", "company"] });
    expect(sent.filter((s) => s === "web")).toHaveLength(1);
  });

  it.each<["person" | "company", Reply]>([["person", 503], ["company", 503], ["company", "timeout"]])(
    "%s search fails for good (%s), the other found coverage: no answer, no charge, no weaker one in its place",
    async (side, failure) => {
      const other = side === "person" ? "company" : "person";
      vendor({ [side]: [failure], [other]: [media({ terrorism: { articles: links("x", 2) } })], web: [] });
      const { output, error } = await sell({ name });
      expect(output).toBeUndefined();
      expect(error!.message).toMatch(/Dilisense media API unavailable: HTTP 503|aborted due to timeout/);
      // The rail does not run the tool again either.
      expect(sent.filter((s) => s === other)).toHaveLength(1);
      expect(sent).not.toContain("web");
    },
  );

  it("waits for the search still running before it lets the fallback answer", async () => {
    vendor({ web: [] });
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes("checkIndividual")) return Response.json({ total_hits: 0 });
      if (String(url).includes("checkEntity")) {
        await new Promise((r) => setTimeout(r, 3000));
        return Response.json(media({ terrorism: { articles: links("c", 1) } }));
      }
      return answer(url, init);
    });
    const { output, error } = await sell({ name });
    expect(output).toBeUndefined();
    expect(error).toBeInstanceOf(Error);
    expect(sent).toEqual([]);
  });

  it("a refused request on one side fails the call and is not hidden by the fallback", async () => {
    vendor({ company: [403], web });
    expect((await sell({ name })).error!.message).toBe("Dilisense validation error: HTTP 403");
    expect(sent).toEqual(["person", "company"]);
  });

  it("fallback failing too: no answer", async () => {
    vendor({ company: [503], web: 500 });
    expect((await sell({ name })).error!.message).toMatch(/both Dilisense and Serper APIs failed/);
  });

  it("the fallback search takes no type, and says it covers both", async () => {
    vi.stubEnv("DILISENSE_API_KEY", "");
    vendor({ web });
    const { output } = await sell({ name: "Volvo Cars AB", entity_type: "company" });
    expect(output).toMatchObject({ source: "serper", screened_as: ["person", "company"], hit_counts_may_include_duplicates: false });
  });
});

describe("time and cost", () => {
  it("runs the two searches at the same time, and gives a repeat less time than a first attempt", async () => {
    const limits: number[] = [];
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { limits.push(ms); return new AbortController().signal; });
    let open = 0, most = 0, failed = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      most = Math.max(most, ++open);
      await new Promise((r) => setTimeout(r, 100));
      open--;
      if (String(url).includes("checkEntity") && !failed) { failed = true; return new Response("", { status: 503 }); }
      return Response.json(EMPTY);
    }));
    await sell({ name: "Rosneft" });
    expect(most).toBe(2);
    expect(limits).toEqual([20_000, 20_000, 5_000]);
    vi.restoreAllMocks();
  });

  it.each([["Volvo Cars AB", 1], ["Rosneft", 2]])("%s: %i vendor searches, each in the cost record of the call", async (name, n) => {
    vendor({});
    const breakdown = await withCallCost(async () => {
      await getExecutor("adverse-media-check")!({ name });
      return snapshotCallCost().cost_breakdown as { vendors: Array<{ provider: string; units: number }> };
    }, 1.1);
    expect(breakdown.vendors.map((v) => [v.provider, v.units])).toEqual(Array.from({ length: n as number }, () => ["dilisense", 1]));
  });
});
