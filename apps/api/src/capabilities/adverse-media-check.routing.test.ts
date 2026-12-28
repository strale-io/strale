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
import { AMBIGUOUS_FORMS, COMPANY_FORMS } from "./lib/screening-input.js";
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
  "Siemens GmbH", "Tesco Stores Limited", 
  "Infosys Technologies Private Limited", "Tata Consultancy Services Limited", "Singapore Airlines Limited",
  "Google Asia Pacific Pte. Ltd.", "Shell Eastern Trading Pte Ltd", "Microsoft Corporation", "Amazon.com, Inc.",
  "Alphabet Inc.", "Goldman Sachs & Co. Ltd", "Novo Nordisk A/S", "Shree Trading Incorporated",
  "Nokia Solutions Oyj", "Assicurazioni Generali S.p.A.", "Podravka d.o.o.", "Prada S.r.l.", "Lego ApS", "Avast s.r.o.",
];
const BOTH_COMPANIES = [
  "JURONG PORT LIMITED", "TESCO PLC", "SINGAPORE AIRLINES LIMITED", "INFOSYS PRIVATE LIMITED", "MICROSOFT CORPORATION",
  "BP p.l.c.", "Guinness Unlimited Company", "Ryanair DAC", "Irish Water CLG", "Blackstone Limited Partnership",
  "Volkswagen do Brasil Ltda", "Samsung Electronics Magyar Kft", "Allegro Sp. z o.o.", "Orlen Sp. z o.o.", "Rosneft",
  "Deutsche Bank", "Spotify AB", "Repsol SA", "Repsol S.A.", "Heineken N.V.", "Jurong Port LIMITED", "Tesco Stores Limited (UK)",
  "Volvo Cars AB", "Koninklijke Philips N.V.", "Petronas Dagangan Bhd", "Nokia Solutions Oy", "Agrofert Holding a.s.", "Porsche Automobil Holding SE",
  "Rolls-Royce Holdings plc", "Vodafone Group Plc", "Goldman Sachs & Co. LLC", "Goldman Sachs & Co.", "Deloitte LLP", "Gazprom Neft PJSC", "Danone SARL",
];
const PEOPLE = [
  "Maria da Silva", "Lars Ab", "Anna Co", "Maria DA SILVA", "MARIA DA SILVA", "Paulo DA COSTA", "Ahmad AS-SAYED",
  "Lee AG", "Kim SE", "Hiroshi ASA", "Peter SIA", "Jan SAS", "Anand S.A.", "Rao N.V.", "Nair K.K", "Test Person",
  "Jean de la Co", "Inga Bv", "O'BRIEN SEAN", "王小明",
  // Initials, surnames and a sole trader's form, after two words or more.
  "Suresh Kumar K.K.", "Suresh Kumar KK", "Venkata Rao N.V.", "Subramanian Iyer S.A.", "Krishna Murthy B.V.", "Hiroshi Ken ASA",
  "Mei Ling SIA", "Kim Min SE", "Paulo de SA", "Jean Paul SAS", "Jean Dupont EIRL", "Anna Maria Co.",
  // Initials after the surname, as is usual in South Asia; a surname that is a legal form; own-name firms.
  "Perera JSC", "Fernando L.L.C.", "Bandara LLP", "Dias OOO", "Silva PLC", "Perera LTD", "Silva INC", "王小明 LLC", "Ronald Corp", "Anna Berg & Co", "Anna Berg and Co.",
  "John Smith t/a Smith Plumbing Ltd", "John Smith T/A Smith Plumbing Limited", "Jane Doe trading as Doe Foods Ltd", "Jane Doe d/b/a Doe Foods, Inc.",
  "Jane Doe dba Doe Foods Inc.", "Jane Doe (doing business as Doe Foods Inc)",
];

describe("which way a name is searched", () => {
  it("covers more than sixty names", () => {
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

  it.each([...AMBIGUOUS_FORMS].flatMap((form) => [`Perera ${form}`, `Suresh Kumar ${form}.`]))("%s: coverage of the person is found", async (person) => {
    vendor({ person: [media({ terrorism: { articles: links("p", 3) } })] });
    expect((await sell({ name: person })).output).toMatchObject({ screened_as: ["person", "company"], total_hits: 3, risk_level: "medium" });
  });

  it.each([...COMPANY_FORMS])("Acme %s: only a company", async (form) => {
    vendor({});
    expect((await sell({ name: `Acme ${form}` })).output!.screened_as).toEqual(["company"]);
    expect((await sell({ name: `ACME ${form.toUpperCase()}` })).output!.screened_as).toEqual(["person", "company"]);
    // The form alone is not a company's name.
    expect((await sell({ name: form })).output!.screened_as).toEqual(["person", "company"]);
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
    const { output } = await sell({ name: "Siemens GmbH", entity_type });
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
      company: [media({ financial_crime: { articles: [{ ...shared, source_link: " https://news.example/shared " }, article("https://news.example/c")] } })],
    });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 3, categories: { financial_crime: 3 }, hit_counts_may_include_duplicates: false });
    expect(output!.top_articles.map((a: any) => [a.source_link, a.matched_as])).toEqual([
      ["https://news.example/p", ["person"]],
      ["https://news.example/c", ["company"]],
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

  it("counts different articles on one page as different, across the two sides and within one", async () => {
    const page = "https://regulator.example/notices";
    const [one, two, three] = [1, 2, 3].map((n) => article(page, { headline: `Notice ${n}`, id: `1:${n}` }));
    vendor({ person: [media({ financial_crime: { articles: [one] } })], company: [media({ financial_crime: { articles: [two, three] } })] });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 3, categories: { financial_crime: 3 }, hit_counts_may_include_duplicates: false });
    expect(output!.top_articles.map((a: any) => a.headline).sort()).toEqual(["Notice 1", "Notice 2", "Notice 3"]);
    // The same headline at another time is another article too.
    vendor({
      person: [media({ regulatory: { articles: [article(page, { headline: "Enforcement notice" })] } })],
      company: [media({ regulatory: { articles: [article(page, { headline: "Enforcement notice" })] } })],
    });
    expect((await sell({ name })).output!.total_hits).toBe(2);
  });

  it("lists the two sides in turns, severe first, so one side's newer hits cannot push out the other's severe one", async () => {
    const severe = article("https://news.example/severe"); // the oldest of all
    for (const [mine, theirs] of [["company", "person"], ["person", "company"]] as const) {
      vendor({
        [theirs]: [media({ political: { articles: links("t", 10) } })],
        [mine]: [media({ regulatory: { articles: links("m", 10) }, terrorism: { articles: [severe] } })],
      });
      const { output } = await sell({ name });
      const listed = output!.top_articles as any[];
      expect(listed).toHaveLength(10);
      expect(listed.slice(0, 2)).toContainEqual(expect.objectContaining({ source_link: severe.source_link, category: "terrorism", matched_as: [mine] }));
      expect(listed.filter((a) => a.matched_as[0] === mine)).toHaveLength(5);
      // Newest first among the rest of a side.
      const minor = listed.filter((a) => a.category === "political").map((a) => a.timestamp);
      expect(minor).toEqual([...minor].sort().reverse());
    }
  });

  it("keeps two articles apart that differ only after the '#'", async () => {
    vendor({
      person: [media({ regulatory: { articles: [article("https://news.example/#/1")] } })],
      company: [media({ regulatory: { articles: [article("https://news.example/#/2")] } })],
    });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ total_hits: 2, categories: { regulatory: 2 } });
    expect(output!.top_articles).toHaveLength(2);
  });

  it("one article in several categories on both sides: found, never netted down to nothing", async () => {
    const x = article("https://news.example/x");
    const answer = { ...media({ financial_crime: { articles: [x] }, regulatory: { articles: [x] }, terrorism: { articles: [x] } }), total_hits: 1 };
    vendor({ person: [answer], company: [answer] });
    expect((await sell({ name })).output).toMatchObject({
      total_hits: 1, risk_level: "medium", categories: { financial_crime: 1, regulatory: 1, terrorism: 1 },
    });
  });

  it.each([{}, []])("hits outside every category (%j) are still hits", async (news_exposures) => {
    vendor({ company: [{ broken: { total_hits: 2, news_exposures } }] });
    expect((await sell({ name })).output).toMatchObject({ source: "dilisense", total_hits: 2, risk_level: "low" });
  });

  it("where the vendor's total counts an article once, a shared one comes off the total once", async () => {
    const [x, y, z] = links("a", 3);
    vendor({
      person: [{ ...media({ financial_crime: { articles: [x, y] }, regulatory: { articles: [x] } }), total_hits: 2 }],
      company: [{ ...media({ financial_crime: { articles: [x, z] }, regulatory: { articles: [x] } }), total_hits: 2 }],
    });
    expect((await sell({ name })).output).toMatchObject({ total_hits: 3, categories: { financial_crime: 3, regulatory: 1 } });
  });

  it("where the vendor's total counts an article once, one shared in two categories comes off the total once", async () => {
    const [x, y, z, w, v] = links("a", 5);
    const answer = (a: Article, b: Article) => ({ ...media({ financial_crime: { articles: [x, a] }, regulatory: { articles: [x, b] } }), total_hits: 3 });
    vendor({ person: [answer(y, z)], company: [answer(w, v)] });
    expect((await sell({ name })).output).toMatchObject({ total_hits: 5, categories: { financial_crime: 3, regulatory: 3 } });
  });

  it("the total is never below either side's or any category's", async () => {
    const ten = links("s", 10);
    for (const [p, c] of [[40, 25], [10, 60], [10, 10]]) {
      vendor({
        person: [{ ...media({ regulatory: { hits: p, articles: ten }, political: { hits: p, articles: ten } }), total_hits: p }],
        company: [{ ...media({ regulatory: { hits: c, articles: ten }, political: { hits: c, articles: ten } }), total_hits: c }],
      });
      const out = (await sell({ name })).output!;
      expect(out.total_hits).toBeGreaterThanOrEqual(Math.max(p, c, ...(Object.values(out.categories) as number[])));
    }
  });

  it("articles shared in one category do not pull the total below another category", async () => {
    const shared = links("shared", 10);
    const answer = (side: string) => ({
      ...media({ regulatory: { hits: 50, articles: links(side, 10) }, political: { hits: 10, articles: shared } }),
      total_hits: 50,
    });
    vendor({ person: [answer("p")], company: [answer("c")] });
    expect((await sell({ name })).output).toMatchObject({ total_hits: 100, categories: { regulatory: 100, political: 10 } });
  });

  it.each([
    ["category hits under a total of 0", { total_hits: 0, news_exposures: { financial_crime: { hits: 3, articles: [] } } }, 3],
    ["a listed article under counts of 0", { total_hits: 0, news_exposures: { financial_crime: { hits: 0, articles: [article("https://news.example/x")] } } }, 1],
  ])("%s is not a clean result, with one search or two", async (_, answer, hits) => {
    for (const entity_type of ["company", undefined]) {
      vendor({ company: [answer as Media] });
      expect((await sell({ name, entity_type })).output).toMatchObject({ total_hits: hits, risk_level: "medium", categories: { financial_crime: hits } });
    }
    // Nor may the fallback answer over it.
    vendor({ person: [503], company: [answer as Media], web: [] });
    const { output, error } = await sell({ name });
    expect(output).toBeUndefined();
    expect(error!.message).toBe("Dilisense media API unavailable: HTTP 503");
    expect(sent).not.toContain("web");
  });

  it("one search keeps the vendor's own counts", async () => {
    vendor({ company: [media({ regulatory: { hits: 4, articles: links("c", 4) } }, 715)] });
    expect((await sell({ name: "Siemens GmbH" })).output).toMatchObject({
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
    ["company", { broken: { total_hits: 0, news_exposures: { regulatory: {} } } }], ["person", { broken: null }], ["person", { broken: { total_hits: "0" } }],
    ["company", { broken: { total_hits: 0, news_exposures: [{ category: "regulatory", hits: 0, articles: [] }] } }], ["company", { broken: { total_hits: -1, news_exposures: {} } }],
    ["person", 429], ["company", 429],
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

  // The supplier says there is coverage, in a shape we cannot count.
  const unreadable: Array<[string, unknown]> = [
    ["a total and a category without a count", { total_hits: 5, news_exposures: { regulatory: {} } }],
    ["a total and no categories", { total_hits: 5 }],
    ["counts in quotes", { total_hits: "5", news_exposures: {} }],
    ["a category count in quotes", { total_hits: 0, news_exposures: { terrorism: { hits: "12", articles: [] } } }],
    ["categories as a list", { total_hits: 0, news_exposures: [{ category: "terrorism", hits: 2, articles: [] }] }],
    ["a count under another key", { result: { total_hits: 10 } }],
    ["a listed article without counts", { news_exposures: { terrorism: { articles: [{ headline: "x" }] } } }],
    ["an empty article under a count", { total_hits: 2, news_exposures: { terrorism: { hits: 2, articles: [null] } } }],
  ];
  it.each(unreadable)("an unreadable answer showing coverage (%s) fails the call, never a fallback that says none", async (_, broken) => {
    for (const replies of [{ person: [{ broken }] }, { company: [{ broken }] }, { person: [{ broken }], company: [503] }, { person: [503, { broken }] }]) {
      vendor({ ...replies, web: [] });
      const { output, error } = await sell({ name });
      expect(output).toBeUndefined();
      expect(error!.message).toBe("Dilisense media API unavailable: its answer shows coverage but could not be read");
      expect(sent).not.toContain("web");
    }
    vendor({ company: [{ broken }], web: [] });
    expect((await sell({ name, entity_type: "company" })).output).toBeUndefined();
    expect(sent).toEqual(["company"]);
  });

  it("an answer cut off after its count fails the call too; a page that is no answer goes to the fallback", async () => {
    for (const [body, falls] of [['{"total_hits": 7, "news_expo', false], ["<html>maintenance</html>", true], ['{"total_hits": 0, "news_expo', true]] as const) {
      vendor({ web });
      const answer = vi.mocked(fetch).getMockImplementation()!;
      vi.mocked(fetch).mockImplementation(async (url, init) => (String(url).includes("checkEntity") ? new Response(body) : answer(url, init)));
      const { output } = await sell({ name });
      expect(output?.source, body).toBe(falls ? "serper" : undefined);
    }
  });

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

  it("quota used up on both sides goes to the fallback, not to the caller as a refused request", async () => {
    vendor({ person: [429], company: [429], web });
    const { output } = await sell({ name });
    expect(output).toMatchObject({ source: "serper", fallback_reason: "dilisense_unavailable" });
    // One repeat each, in either order (the waits are jittered), then one web search.
    expect([...sides()].sort()).toEqual(["company", "company", "person", "person"]);
    expect(sent[4]).toBe("web");
  });

  // The refused side answers first or last, and the other side is clean, finds coverage or is down.
  const others: Array<[string, Reply[]]> = [
    ["clean", [EMPTY]], ["with coverage", [media({ terrorism: { articles: [article("https://news.example/t")] } })]], ["down", [503]], ["timing out", ["timeout"]],
  ];
  it.each(others.flatMap(([label, reply]) =>
    [400, 403].flatMap((status) => (["person", "company"] as const).flatMap((side) => [0, 4000].map((wait) => ({ label, reply, status, side, wait }))))
  ))("$side refused ($status) after $wait ms, the other $label: the refusal, whatever the order", async ({ reply, status, side, wait }) => {
    vendor({ [side]: [status], [side === "person" ? "company" : "person"]: reply, web });
    const answer = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      const refusedSide = String(url).includes(side === "company" ? "checkEntity" : "checkIndividual");
      await new Promise((r) => setTimeout(r, refusedSide ? wait : 1000));
      return answer(url, init);
    });
    const { output, error } = await sell({ name });
    expect(output).toBeUndefined();
    expect(error!.message).toBe(`Dilisense validation error: HTTP ${status}`);
    expect(sent).not.toContain("web");
  });

  it("a refusal that comes only on the repeat counts the same", async () => {
    vendor({ person: [503], company: [503, 403], web });
    expect((await sell({ name })).error!.message).toBe("Dilisense validation error: HTTP 403");
  });

  it("fallback failing too: no answer", async () => {
    vendor({ company: [503], web: 500 });
    expect((await sell({ name })).error!.message).toMatch(/both Dilisense and Serper APIs failed/);
  });

  it("the fallback search takes no type, and says it covers both", async () => {
    vi.stubEnv("DILISENSE_API_KEY", "");
    vendor({ web });
    const { output } = await sell({ name: "Siemens GmbH", entity_type: "company" });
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

  /** Every request hangs until its own time limit, except that Dilisense answers 503 after `failAfter` ms. */
  async function slowCall(failAfter: number, entity_type?: string) {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const requests: Array<{ at: number; limit: number; web: boolean }> = [];
    const start = Date.now();
    let limit = 0;
    const spy = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { limit = ms; return new AbortController().signal; });
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      const web = String(url).includes("serper.dev");
      const mine = limit;
      requests.push({ at: Date.now() - start, limit: mine, web });
      if (!web && failAfter < mine) {
        await new Promise((r) => setTimeout(r, failAfter));
        return new Response("", { status: 503 });
      }
      await new Promise((r) => setTimeout(r, mine));
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    }));
    let took = 0;
    const call = getExecutor("adverse-media-check")!({ name: "Rosneft", entity_type }).catch(() => { took = Date.now() - start; });
    while (!took) await vi.advanceTimersByTimeAsync(250);
    await call;
    spy.mockRestore();
    return { took, requests };
  }

  it("a repeat gets no more than what is left of the vendor's 20 seconds", async () => {
    const { requests } = await slowCall(16_000, "company");
    const [first, repeat] = requests.filter((r) => !r.web);
    expect(first.limit).toBe(20_000);
    // The wait before a repeat is random, from exactly one second up, so the limit is checked against when it went out.
    expect(repeat.at).toBeGreaterThanOrEqual(17_000);
    expect(repeat.limit).toBe(20_000 - repeat.at);
  });

  it("no repeat is sent when it could not finish", async () => {
    const { requests } = await slowCall(19_500);
    expect(requests.filter((r) => !r.web)).toHaveLength(2);
  });

  it.each([0, 3_000, 14_000, 16_000, 18_700, 19_900, 60_000])("vendor failing after %i ms: the whole call, fallback included, ends within 28 seconds", async (failAfter) => {
    const { took, requests } = await slowCall(failAfter);
    expect(took).toBeLessThanOrEqual(28_250); // the clock moves in steps of 250 ms
    expect(requests.some((r) => r.web)).toBe(true);
  });

  it.each([["Siemens GmbH", 1], ["Volvo Cars AB", 2], ["Rosneft", 2]])("%s: %i vendor searches, each in the cost record of the call", async (name, n) => {
    vendor({});
    const breakdown = await withCallCost(async () => {
      await getExecutor("adverse-media-check")!({ name });
      return snapshotCallCost().cost_breakdown as { vendors: Array<{ provider: string; units: number }> };
    }, 1.1);
    expect(breakdown.vendors.map((v) => [v.provider, v.units])).toEqual(Array.from({ length: n as number }, () => ["dilisense", 1]));
  });
});
