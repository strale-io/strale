/**
 * uk-tender-search against Contracts Finder replies (no network). RECORDED
 * holds real notices as the source served them, escapes included, with their
 * descriptions withheld. FRAMEWORK is a real notice too, except its
 * description. Everything else is invented in the source's shape. The people
 * and contact details stand in for what buyers write in a description, to
 * prove that none of it is returned.
 *
 * The tool reads the whole open list and matches it itself, so every reply
 * here is a whole list: list() adds notices that match nothing here.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "./uk-tender-search.js";
import { getExecutor } from "./index.js";
import {
  ATTRIBUTION,
  COVERAGE_NOTE,
  MAX_NOTICES,
  MIN_NOTICES,
  holdsListForTests,
  otherCurrency,
  plainText,
  readTerms,
  resetCooldownForTests,
  resetListForTests,
  sameWord,
  searchableText,
  withoutContacts,
} from "./uk-tender-search.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

type Out = Record<string, any>;

const ALL_TYPES = ["Contract", "PreProcurement", "Pipeline"];
/** A description that matches no search below. */
const PLAIN = "See the documents.";

const notice = (over: Out = {}): Out => ({
  id: "0540e547-aeb2-4e3a-a165-8dd00c8efb30",
  noticeIdentifier: "BIP916280981",
  title: "IT and Cyber Security Services",
  description: "Contact Alex Example, alex@example.com, 020 7946 0958. Managed cyber security for schools.",
  publishedDate: "2025-06-02T10:00:00+01:00",
  deadlineDate: "2029-05-31T17:00:00+01:00",
  valueLow: 0,
  valueHigh: 0,
  postcode: "ZZ99 9ZZ",
  coordinates: "51.5,-0.1",
  noticeType: "Contract",
  noticeStatus: "Open",
  isSuitableForSme: true,
  isSuitableForVco: false,
  awardedSupplier: "WITHHELD SUPPLIER",
  organisationName: "Example Borough Council",
  cpvCodes: "72000000",
  regionText: "Any region",
  start: "2025-06-02T00:00:00+01:00",
  end: "2029-06-01T00:00:00+01:00",
  ...over,
});
const FRAMEWORK = notice({
  id: "4c8a6f7a-ea75-4463-b05a-a56c140a7582",
  noticeIdentifier: "RM3764.iii.",
  title: "Cyber Security Services 3",
  organisationName: "Government Commercial Agency",
  publishedDate: "2022-12-20T11:49:49Z",
  deadlineDate: "2029-02-11T23:59:00Z",
  valueLow: 800000000,
  valueHigh: 0,
  cpvCodes: "72500000 72600000 72800000",
  start: "2029-02-12T00:00:00Z",
  end: "2029-02-13T00:00:00Z",
});

const FILLER = Array.from({ length: MIN_NOTICES }, (_, i) =>
  notice({
    id: `filler-${i}`, noticeIdentifier: `filler-${i}`, title: "Filler", description: "Filler", organisationName: "Filler", cpvCodes: "98000000",
    regionText: "Wales", valueLow: 5000, valueHigh: 5000, noticeType: ALL_TYPES[i % 3],
  }),
);
const reply = (items: Out[]) => ({ hitCount: items.length, noticeList: items.map((item) => ({ score: 1, item })), maxHits: 1000 });
/** A whole open list with these notices in it. */
const list = (...items: Out[]) => reply([...items.map((item, i) => ({ ...item, id: items.some((o, j) => j < i && o.id === item.id) ? `${item.id}-${i}` : item.id })), ...FILLER]);
const sent: { url: string; criteria: Out; size: number; init: RequestInit }[] = [];

function serve(reply: { status?: number; body?: unknown; text?: string } | Error) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const { searchCriteria, size } = JSON.parse(String(init.body));
    sent.push({ url, criteria: searchCriteria, size, init });
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), { status: reply.status ?? 200 });
  });
}

const search = async (input: Record<string, unknown>) =>
  (await getExecutor("uk-tender-search")!(input)) as { output: Out; provenance: Out };
/** One search on its own: no list kept from an earlier one. */
const run = (input: Record<string, unknown>) => {
  resetListForTests();
  return search(input);
};
const failure = (input: Record<string, unknown>) => run(input).then(() => null, (e: unknown) => e);
const ids = (o: Out) => o.notices.map((n: Out) => n.reference);
const NONE_LEFT_OUT = { value_not_stated: 0, region_not_stated: 0, deadline_not_stated: 0, deadline_passed: 0, only_some_words: 0 };
const WORD_FORMS = /matched by rule: as typed, plurals, and forms in -ing and -ed.*cleaning as well as cleaner/;

beforeEach(() => {
  resetCooldownForTests();
  sent.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("uk-tender-search", () => {
  it("[success] returns the open tenders for a phrase, newest first", async () => {
    serve({ body: list(FRAMEWORK, notice()) });
    const { output, provenance } = await run({ keywords: "Cyber Security", match: "exact_phrase" });
    expect(sent[0].url).toBe("https://www.contractsfinder.service.gov.uk/api/rest/2/search_notices/json");
    expect(sent[0].criteria).toEqual({ statuses: ["Open"], types: ALL_TYPES });
    expect(sent[0].size).toBe(MAX_NOTICES);
    expect(output).toMatchObject({
      result: "found",
      summary: '2 open tenders on Contracts Finder for the phrase "cyber security".',
      total_matches: 2,
      matches_without_filters: 2,
      matches_by_type: { tender: 2, early_engagement: 0, future_opportunity: 0 },
      open_notices_searched: MIN_NOTICES + 2,
      returned: 2,
      truncated: false,
      coverage_note: COVERAGE_NOTE,
      attribution: ATTRIBUTION,
    });
    expect(ids(output)).toEqual(["BIP916280981", "RM3764.iii."]);
    expect(output.notices[1]).toEqual({
      notice_id: "4c8a6f7a-ea75-4463-b05a-a56c140a7582",
      reference: "RM3764.iii.",
      title: "Cyber Security Services 3",
      buyer: "Government Commercial Agency",
      notice_type: "tender",
      matched_words: [{ word: "cyber security", as_typed: true, found_as: ["cyber security"], found_in: ["title", "description"] }],
      cpv_codes: ["72500000", "72600000", "72800000"],
      cpv_match: null,
      value_low_gbp: 800000000,
      value_high_gbp: null, // 0 means not stated
      value_other_currency: null,
      published_date: "2022-12-20",
      deadline: "2029-02-11T23:59:00Z",
      contract_start: "2029-02-12",
      contract_end: "2029-02-13",
      regions: ["Any region"],
      regions_total: 1,
      suitable_for_sme: true,
      suitable_for_vcse: false,
    });
    expect(output.notices[0].value_low_gbp).toBeNull();
    expect(provenance).toEqual({ source: "contractsfinder.service.gov.uk", fetched_at: output.list_read_at });
    expect(Math.abs(Date.parse(output.list_read_at) - Date.now())).toBeLessThan(60_000);
  });

  it("[success] returns no contact details, description, supplier, address or link", async () => {
    serve({
      body: list(
        notice({ title: "Cyber security, queries to alex@example.com or 020 7946 0958", noticeIdentifier: "alex@example.com" }),
      ),
    });
    const { output } = await run({ keywords: "cyber" });
    const text = JSON.stringify(output);
    expect(text).not.toMatch(/Alex|example\.com|7946|WITHHELD|ZZ99|51\.5/i);
    expect(text).not.toMatch(/https?:|www\./);
    expect(output.notices[0]).toMatchObject({
      reference: null,
      title: "Cyber security, queries to [contact removed] or [contact removed]",
    });
  });

  it("keeps only notices with every word", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "both", title: "School cleaning", description: PLAIN }),
        notice({ noticeIdentifier: "split", title: "Cleaning needed", description: "For three schools" }),
        notice({ noticeIdentifier: "one", title: "School meals", description: PLAIN }),
      ),
    });
    const { output } = await run({ keywords: "the cleaning of schools" });
    expect(ids(output)).toEqual(["both", "split"]);
    expect(output.notices[1].matched_words).toEqual([
      { word: "cleaning", as_typed: true, found_as: ["cleaning"], found_in: ["title"] },
      { word: "schools", as_typed: true, found_as: ["schools"], found_in: ["description"] },
    ]);
    expect(output.left_out).toEqual({ ...NONE_LEFT_OUT, only_some_words: 1 });
    expect(output.summary).toContain("1 more holds only some of the words and is left out; set match to any_word to see them.");
    expect(ids((await run({ keywords: "school cleaning", match: "any_word" })).output)).toEqual(["both", "split", "one"]);
  });

  it("puts notices with the CPV code or a narrower one before wider ones", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "wider", cpvCodes: "90000000", publishedDate: "2026-12-01T00:00:00Z" }),
        notice({ noticeIdentifier: "narrower", cpvCodes: "90911200" }),
        notice({ noticeIdentifier: "one of two codes", cpvCodes: "45000000 90910000" }),
        notice({ noticeIdentifier: "beside it", cpvCodes: "90920000 90500000 09100000" }),
      ),
    });
    const { output } = await run({ cpv_code: "90910000-9" });
    expect(output.notices.map((n: Out) => [n.reference, n.cpv_match])).toEqual([
      ["narrower", "code_or_narrower"],
      ["one of two codes", "code_or_narrower"],
      ["wider", "broader"],
    ]);
  });

  it("filters by region, value and deadline, and counts notices that do not state them", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "fits", regionText: "Wales,London", valueLow: 50000, valueHigh: 90000 }),
        notice({ noticeIdentifier: "anywhere", valueLow: 70000 }),
        notice({ noticeIdentifier: "elsewhere", regionText: "Scotland", valueLow: 70000 }),
        notice({ noticeIdentifier: "too big", regionText: "Wales", valueLow: 200000, valueHigh: 200000 }),
        notice({ noticeIdentifier: "too late", valueLow: 70000, deadlineDate: "2030-01-01T00:00:00Z" }),
        notice({ noticeIdentifier: "no value", regionText: "Wales" }),
        notice({ noticeIdentifier: "no region", regionText: "", valueLow: 70000 }),
        notice({ noticeIdentifier: "no deadline", valueLow: 70000, deadlineDate: null }),
      ),
    });
    const { output } = await run({ keywords: "security", region: "wales", min_value_gbp: 60000, max_value_gbp: 100000, deadline_to: "2029-05-31" });
    expect(ids(output)).toEqual(["fits", "anywhere"]);
    expect(output.left_out).toEqual({ ...NONE_LEFT_OUT, value_not_stated: 1, region_not_stated: 1, deadline_not_stated: 1 });
    expect(output.summary).toContain(
      "2 open tenders on Contracts Finder for all of: security, region Wales, value £60,000 to £100,000, deadline up to 2029-05-31. 3 more may fit but are left out",
    );
  });

  it("drops anything that is not open or not the type asked for, even if the source sends it", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "awarded", noticeStatus: "Awarded" }),
        notice({ noticeIdentifier: "early", noticeType: "PreProcurement" }),
        notice({ noticeIdentifier: "tender" }),
      ),
    });
    expect(ids((await run({ keywords: "security" })).output)).toEqual(["tender"]);
    expect(ids((await run({ keywords: "security", notice_type: "any" })).output)).toEqual(["early", "tender"]);
  });

  it("names the type it searched, and counts matches of the other types", async () => {
    const early = (n: number) => notice({ id: `early-${n}`, noticeType: "PreProcurement", valueHigh: 5000 });
    serve({ body: list(early(1), early(2), notice({ noticeType: "Pipeline", valueHigh: 9_000_000 })) });
    const { output } = await run({ keywords: "security", max_value_gbp: 10_000 });
    expect(output).toMatchObject({
      result: "not_found",
      total_matches: 0,
      matches_by_type: { tender: 0, early_engagement: 2, future_opportunity: 0 },
      left_out: { value_not_stated: 0 },
    });
    expect(output.summary).toContain(
      "No open tender on Contracts Finder for all of: security, value up to £10,000. " +
        "The same search also matches 2 open early engagement notices; set notice_type to see them.",
    );
    const any = (await run({ keywords: "security", notice_type: "any" })).output;
    expect(any.summary).toBe("3 open notices of all types on Contracts Finder for all of: security.");
  });

  it("finds a notice by its reference", async () => {
    serve({ body: list(FRAMEWORK) });
    const { output } = await run({ keywords: "RM3764" });
    expect(output.result).toBe("found");
    expect(output.notices[0].matched_words).toEqual([{ word: "rm3764", as_typed: true, found_as: ["rm3764"], found_in: ["reference"] }]);

    // Nine digits in a reference are not a phone number; a phone number there is.
    serve({ body: list(notice()) });
    expect(ids((await run({ keywords: "BIP916280981" })).output)).toEqual(["BIP916280981"]);
    serve({ body: list(notice({ noticeIdentifier: "Call 01632 960123" })) });
    expect((await run({ keywords: "960123" })).output.result).toBe("not_found");
  });

  describe("a notice is a match only when the words are found in it", () => {
    const say = (noticeIdentifier: string, title: string, over: Out = {}) => notice({ noticeIdentifier, title, description: PLAIN, ...over });

    it("LED: capitals before 'led', and never Lead", async () => {
      serve({
        body: list(
          say("small", "A clinician-led service", { publishedDate: "2026-12-01T00:00:00Z" }),
          say("capitals", "LED street lights"),
          say("plural", "Supply of LEDs"),
          say("no", "Lead contractor"),
        ),
      });
      const { output } = await run({ keywords: "LED" });
      expect(ids(output)).toEqual(["capitals", "plural", "small"]);
      expect(output.notices.map((n: Out) => n.matched_words[0])).toEqual([
        { word: "LED", as_typed: true, found_as: ["LED"], found_in: ["title"] },
        { word: "LED", as_typed: true, found_as: ["LEDs"], found_in: ["title"] },
        { word: "LED", as_typed: false, found_as: ["led"], found_in: ["title"] },
      ]);
      expect(output.summary).toContain("1 of them has a word only in another form or in small letters, which can mean something else: see found_as.");
    });

    it("any_word needs one of the words, exact_phrase all of them side by side", async () => {
      serve({ body: list(say("janitor", "Janitors for schools"), say("cleaning", "Cleaning services"), say("doors", "Fire doors"), say("apart", "Doors, fire rated")) });
      expect(ids((await run({ keywords: "cleaner janitor", match: "any_word" })).output)).toEqual(["janitor"]);
      expect(ids((await run({ keywords: "fire doors", match: "exact_phrase" })).output)).toEqual(["doors"]);
    });

    it.each([
      ["school cleaner", "School cleaning", { only_some_words: 1 }],
      ["cleaners", "School cleaning", {}],
    ])("an empty answer for %s says which forms to try", async (keywords, title, left) => {
      serve({ body: list(say("cleaning", title)) });
      const { output } = await run({ keywords });
      expect(output).toMatchObject({ result: "not_found", total_matches: 0, notices: [], left_out: { ...NONE_LEFT_OUT, ...left } });
      expect(output.summary).toMatch(WORD_FORMS);
    });
  });

  describe("filters", () => {
    const say = (noticeIdentifier: string, over: Out = {}) => notice({ noticeIdentifier, title: "Cleaning", description: PLAIN, ...over });

    it("names every filter in force, and says when they emptied the answer", async () => {
      serve({ body: list(...Array.from({ length: 20 }, (_, i) => say(`n${i}`, { valueLow: 900_000, valueHigh: 900_000 }))) });
      const one = (await run({ keywords: "cleaning", min_value_gbp: 1, max_value_gbp: 20_000 })).output;
      expect(one).toMatchObject({ result: "not_found", matches_without_filters: 20, left_out: NONE_LEFT_OUT });
      expect(one.summary).toBe(
        "No open tender on Contracts Finder for all of: cleaning, value £1 to £20,000. 20 open tenders match without the value filter.",
      );
      const all = (
        await run({
          keywords: "cleaning", cpv_code: "90910000", region: "Wales", min_value_gbp: 1_000_000, published_from: "2026-01-01",
          deadline_from: "2027-01-01", deadline_to: "2028-01-01",
        })
      ).output;
      expect(all.summary).toBe(
        "No open tender on Contracts Finder for all of: cleaning, CPV 90910000, region Wales, value from £1,000,000, " +
          "published from 2026-01-01, deadline 2027-01-01 to 2028-01-01. " +
          "20 open tenders match without the CPV code, region, value, publication date and deadline filters.",
      );
      // The words themselves are not there, so the filters are not to blame.
      const none = (await run({ keywords: "cleaner", max_value_gbp: 20_000 })).output;
      expect(none.summary).toMatch(/^No open tender on Contracts Finder for all of: cleaner, value up to £20,000\. Words are matched by rule/);
      expect(none.matches_without_filters).toBe(0);
      const code = (await run({ cpv_code: "72000000", deadline_from: "2040-01-01" })).output;
      expect(code.summary).toBe("No open tender on Contracts Finder for CPV 72000000, deadline from 2040-01-01. 20 open tenders match without the deadline filter.");
    });

    it("counts a notice as left out only when nothing it states rules it out", async () => {
      const wales = { regionText: "Wales", valueLow: 5000, valueHigh: 5000, deadlineDate: "2028-01-10T12:00:00Z", publishedDate: "2026-06-01T12:00:00Z" };
      const query = { keywords: "cleaning", region: "Wales", max_value_gbp: 10_000, deadline_to: "2028-01-31", published_from: "2026-01-01" };
      const noValue = { valueLow: 0, valueHigh: 0 };
      const cases: [string, Out, Out][] = [
        ["fits", {}, {}],
        ["no value", noValue, { value_not_stated: 1 }],
        ["no region", { regionText: "" }, { region_not_stated: 1 }],
        ["no deadline", { deadlineDate: null }, { deadline_not_stated: 1 }],
        ["nothing stated is counted once", { ...noValue, regionText: "", deadlineDate: null }, { value_not_stated: 1 }],
        ["no value, other region", { ...noValue, regionText: "London" }, {}],
        ["no value, closes too late", { ...noValue, deadlineDate: "2029-01-01T00:00:00Z" }, {}],
        ["no region, too dear", { regionText: "", valueLow: 50_000 }, {}],
        ["no deadline, other region", { deadlineDate: null, regionText: "London" }, {}],
        ["no value, too old", { ...noValue, publishedDate: "2025-06-01T12:00:00Z" }, {}],
        ["closed", { deadlineDate: "2026-01-10T12:00:00Z" }, { deadline_passed: 1 }],
        ["closed, other region", { deadlineDate: "2026-01-10T12:00:00Z", regionText: "London" }, {}],
        ["one word, no value", { ...noValue, title: "Windows" }, {}],
        ["one word", { title: "Windows" }, {}],
        ["other type, no value", { ...noValue, noticeType: "Pipeline" }, {}],
      ];
      for (const [name, over, left] of cases) {
        serve({ body: list(say(name, { ...wales, ...over })) });
        const { output } = await run(query);
        expect([name, output.total_matches, output.left_out]).toEqual([name, name === "fits" ? 1 : 0, { ...NONE_LEFT_OUT, ...left }]);
      }
      serve({ body: list(say("some", { ...wales, title: "Windows" }), say("some, too dear", { ...wales, title: "Windows", valueLow: 50_000 }),
          say("some, no value", { ...wales, ...noValue, title: "Windows" }), say("some, closed", { ...wales, title: "Windows", deadlineDate: "2026-01-10T12:00:00Z" })) });
      expect((await run({ ...query, keywords: "window cleaning" })).output.left_out).toEqual({ ...NONE_LEFT_OUT, only_some_words: 1 });
    });

    it("a value with one end stated fits, does not fit, or is counted", async () => {
      serve({
        body: list(
          say("up to 12m", { valueLow: 0, valueHigh: 12_000_000 }),
          say("up to 8m", { valueLow: 0, valueHigh: 8_000_000 }),
          say("from 2m", { valueLow: 2_000_000, valueHigh: 0 }),
        ),
      });
      const left = async (input: Out) => {
        const { output } = await run({ keywords: "cleaning", ...input });
        return [ids(output), output.left_out.value_not_stated];
      };
      expect(await left({ max_value_gbp: 10_000_000 })).toEqual([["up to 8m", "from 2m"], 1]);
      expect(await left({ min_value_gbp: 10_000_000 })).toEqual([["up to 12m"], 1]);
      expect(await left({ max_value_gbp: 1_000_000 })).toEqual([[], 2]);
    });

    it("takes the first and last day whole, by the clock in the UK", async () => {
      serve({
        body: list(
          // 23:30 UTC on 30 June is 1 July in London.
          say("first", { publishedDate: "2026-06-30T23:30:00Z", deadlineDate: "2028-06-30T23:30:00Z" }),
          say("day before", { publishedDate: "2026-06-30T22:30:00Z", deadlineDate: "2028-06-30T22:30:00Z" }),
        ),
      });
      expect(ids((await run({ keywords: "cleaning", published_from: "2026-07-01" })).output)).toEqual(["first"]);
      expect(ids((await run({ keywords: "cleaning", published_from: "2026-06-30" })).output)).toEqual(["first", "day before"]);
      expect(ids((await run({ keywords: "cleaning", deadline_from: "2028-07-01" })).output)).toEqual(["first"]);
      expect(ids((await run({ keywords: "cleaning", deadline_to: "2028-06-30" })).output)).toEqual(["day before"]);
      expect((await run({ keywords: "cleaning", published_from: "2026-07-01" })).output.notices[0].published_date).toBe("2026-07-01");
    });
  });

  describe("phrases with signs in them, on notices as the source served them", () => {
    const RECORDED: Out[] = JSON.parse(readFileSync(new URL("./__fixtures__/contracts-finder-open-notices-2026-12-23.json", import.meta.url), "utf8")).notices;
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
      serve({ body: list(...RECORDED) });
    });
    it.each([
      ["children's services", "IT-285-6738-HCC2113140"],
      ["children\u2019s services", "IT-285-6738-HCC2113140"],
      ["Children's Services (CS) & Adult Care Services", "IT-285-6738-HCC2113140"],
      ["Enfield & Haringey", "ENFLD001-DN758068-24304138"],
      ["Enfield and Haringey Children's", "ENFLD001-DN758068-24304138"],
      ["Wigan & Leigh College", "83d3c433-492c-4ebc-9a0a-5c85bfa99d5f"],
      ["South Holland/South Kesteven", "LINCOLN001-DN779356-31446453"],
      ["South Holland / South Kesteven", "LINCOLN001-DN779356-31446453"],
      ["pickup-type vehicles", "PFRU2-2025-859"],
      ["canopy, towbar, and winch", "PFRU2-2025-859"],
      ["Newcastle-under-Lyme", "MT238725"],
      ["Newcastle under Lyme", "MT238725"],
      ["\u201cInternal Fit-out\u201d", "YPO001-DN347206-57231038"],
      ["Slipway, Dhekelia", "tender_561623/1634516"],
    ])("%s", async (keywords, reference) => {
      const { output } = await run({ keywords, match: "exact_phrase", notice_type: "any" });
      expect(ids(output)).toEqual([reference]);
      expect(ids((await run({ keywords, notice_type: "any" })).output)).toContain(reference);
    });
    it("needs the same words in the same order", async () => {
      for (const keywords of ["Haringey & Enfield", "Enfield Haringey", "children's service", "towbar winch"]) {
        expect((await run({ keywords, match: "exact_phrase", notice_type: "any" })).output.total_matches).toBe(0);
      }
    });
    it("finds every notice by its own title and reference", async () => {
      for (const n of RECORDED) {
        // Twelve words is the most a search takes.
        const title = plainText(n.title).split(" ").slice(0, 8).join(" ");
        for (const keywords of [title, n.noticeIdentifier as string]) {
          const { output } = await run({ keywords, match: "exact_phrase", notice_type: "any" });
          expect(ids(output)).toEqual([n.noticeIdentifier]);
        }
      }
    });
    it("shows the phrase as typed and as found", async () => {
      const { output } = await run({ keywords: "Enfield & Haringey", match: "exact_phrase", notice_type: "any" });
      expect(output.query.keywords).toBe("enfield & haringey");
      expect(output.summary).toBe('1 open notice of any type on Contracts Finder for the phrase "enfield & haringey".');
      expect(output.notices[0].matched_words).toEqual([
        { word: "enfield & haringey", as_typed: true, found_as: ["enfield & haringey"], found_in: ["title"] },
      ]);
    });
  });

  describe("signs other search boxes act on", () => {
    const hint = async (input: Out) => {
      serve({ body: list(notice()) });
      return (await run(input)).output.summary as string;
    };
    it.each([
      [{ keywords: '"cyber security"' }, /Quotation marks have no effect; set match to exact_phrase/],
      [{ keywords: '"cyber security" fire', match: "exact_phrase" }, /Quotation marks have no effect inside a phrase/],
      [{ keywords: "security OR audit" }, /OR is an ordinary word here, not a command; match sets how the words combine\./],
      [{ keywords: "security NOT audit" }, /NOT is an ordinary word here.*no word can be excluded/],
      [{ keywords: "secur* services" }, /A \*, \+ or - beside a word has no effect/],
      [{ keywords: "security -audit" }, /A \*, \+ or - beside a word has no effect/],
    ])("%o says so", async (input, message) => {
      expect(await hint(input)).toMatch(message);
    });
    it.each([
      { keywords: '"cyber security"', match: "exact_phrase" },
      { keywords: "managed cyber security" },
      { keywords: "security or audit" },
      { keywords: "OR and audit", match: "any_word" },
      { keywords: "BIP-916 - audit" },
    ])("%o needs no such note", async (input) => {
      expect(await hint(input)).not.toMatch(/no effect|ordinary word/);
    });
  });

  describe("joined parts are looked for side by side", () => {
    const text = (title: string) => ({ title, description: PLAIN });
    it.each([
      ["R&D", "R&D tax advice", "Road repairs, section D"],
      ["R & D", "Research (R & D)", "D and R"],
      ["R&D", "R and D work", "R D"],
      ["M&E", "M&E works", "E and M"],
      ["e-learning", "E-learning platform", "Learning about e numbers"],
      ["e-learning", "e learning", "Learning"],
      ["24/7", "A 24/7 helpdesk", "7 days, 24 vans"],
      ["AB/21/339", "Tender AB/21/339", "AB 339 of 21"],
      ["i.t.", "IT helpdesk", "Is it open"],
      ["I.t.", "i.t. helpdesk", "Is it open"],
      ["in-house", "In-house catering", "A house in town"],
    ])("%s finds '%s', not '%s'", async (keywords, yes, no) => {
      serve({ body: list(notice({ noticeIdentifier: "yes", ...text(yes) }), notice({ noticeIdentifier: "no", ...text(no) })) });
      const { output } = await run({ keywords });
      expect(ids(output)).toEqual(["yes"]);
      expect(output.summary).not.toContain("matched by rule");
    });

    it("says how to look for a joined word that is not found", async () => {
      serve({ body: list(notice({ ...text("Elearning platform") })) });
      const empty = (await run({ keywords: "e-learning" })).output;
      expect(empty.summary).toContain("e-learning is matched only with its parts side by side; also try it as one word (elearning).");
      expect((await run({ keywords: "carpark" })).output.summary).toContain("car park as well as carpark");
      expect((await run({ keywords: "elearning" })).output.total_matches).toBe(1);
    });

    it("reads a slash between words as two words, and keeps a reference together", () => {
      expect(readTerms("cleaning/maintenance").map((t) => t.text)).toEqual(["cleaning", "maintenance"]);
      expect(readTerms("2019/S 061-140763").map((t) => t.parts)).toEqual([["2019", "s"], ["061", "140763"]]);
    });
  });

  it("says so when the list is cut by limit", async () => {
    serve({ body: list(FRAMEWORK, notice()) });
    const cut = (await run({ keywords: "security", limit: 1 })).output;
    expect(cut).toMatchObject({ total_matches: 2, returned: 1, truncated: true });
    expect(cut.summary).toContain("raise limit");
  });

  describe("IT, which is also the word 'it'", () => {
    const bothWords = notice({ noticeIdentifier: "both", title: "IT systems support", description: PLAIN });
    const catering = notice({ noticeIdentifier: "catering", title: "Catering service", description: "It must use our booking systems" });
    const dotted = notice({ noticeIdentifier: "dotted", title: "I.T. equipment", description: PLAIN });

    it.each(["IT systems", "it systems", "It systems", "I.T. systems", "i.t. systems"])("%s finds only notices that say IT and systems", async (keywords) => {
      serve({ body: list(bothWords, catering, dotted) });
      const { output } = await run({ keywords });
      expect(ids(output)).toEqual(["both"]);
      expect(output.query).toMatchObject({ keywords: "IT systems", ignored_words: [] });
      expect(output.summary).toContain("all of: IT systems");
      expect(output.summary).toContain("IT is read as information technology");
    });

    it.each(["IT", "it"])("%s alone", async (keywords) => {
      serve({ body: list(bothWords, catering, dotted) });
      expect(ids((await run({ keywords })).output)).toEqual(["both", "dotted"]);
    });

    it("is not a tender number that starts with IT", async () => {
      serve({ body: list(notice({ noticeIdentifier: "IT-379-1798", title: "Catering", description: PLAIN })) });
      expect((await run({ keywords: "IT" })).output.result).toBe("not_found");
      const byReference = (await run({ keywords: "IT-379-1798" })).output;
      expect(byReference.result).toBe("found");
      expect(byReference.summary).not.toContain("information technology");
    });

    it("any_word also finds a notice that says only IT", async () => {
      serve({ body: list(bothWords, catering, dotted) });
      expect(ids((await run({ keywords: "IT catering", match: "any_word" })).output)).toEqual(["both", "catering", "dotted"]);
    });

    it("exact_phrase needs IT in its place, within one field", async () => {
      const split = notice({ noticeIdentifier: "split", title: "Managed IT", description: "Systems for schools" });
      const other = notice({ noticeIdentifier: "other form", title: "An IT system", description: PLAIN });
      serve({ body: list(bothWords, catering, split, other) });
      expect(ids((await run({ keywords: "it systems", match: "exact_phrase" })).output)).toEqual(["both"]);
    });
  });

  it("keeps other short words that mean something", async () => {
    for (const word of ["AI", "HR", "PR", "GP", "EV"]) {
      serve({
        body: list(
          notice({ noticeIdentifier: "hit", title: `${word} services`, description: PLAIN }),
          notice({ noticeIdentifier: "miss", title: "Other services", description: PLAIN }),
        ),
      });
      sent.length = 0;
      const { output } = await run({ keywords: `${word} services` });
      expect(ids(output)).toEqual(["hit"]);
      expect(output.query.ignored_words).toEqual([]);
    }
  });

  it("lists every word it ignored, and ignores none in a phrase", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "said", title: "Supply of vehicles", description: PLAIN }),
        notice({ noticeIdentifier: "not said", title: "Supply and hire of vehicles", description: PLAIN }),
      ),
    });
    const words = (await run({ keywords: "the supply of the vehicles" })).output;
    expect(words.query).toMatchObject({ keywords: "supply vehicles", ignored_words: ["the", "of"] });
    expect(words.summary).toContain("Common words not searched for: the, of.");
    expect(ids(words)).toEqual(["said", "not said"]);

    serve({ body: list(notice({ noticeIdentifier: "said", title: "Supply of vehicles", description: PLAIN })) });
    const phrase = (await run({ keywords: "supply of vehicles", match: "exact_phrase" })).output;
    expect(ids(phrase)).toEqual(["said"]);
    expect(phrase.query.ignored_words).toEqual([]);
  });

  it("reads the source's year 1 as not stated, in every date", async () => {
    const unset = "0001-01-01T00:00:00Z";
    serve({ body: list(notice({ deadlineDate: unset, start: unset, end: unset, publishedDate: unset })) });
    const [n] = (await run({ keywords: "security" })).output.notices;
    expect(n).toMatchObject({ deadline: null, contract_start: null, contract_end: null, published_date: null });
    const filtered = (await run({ keywords: "security", deadline_to: "2030-01-01" })).output;
    expect(filtered).toMatchObject({ total_matches: 0, left_out: { deadline_not_stated: 1, deadline_passed: 0 } });
  });

  it("reads a value of £1 or less as not stated, which is what buyers type to fill the field", async () => {
    serve({
      body: list(
        notice({ noticeIdentifier: "penny", valueLow: 0.01, valueHigh: 0.01 }),
        notice({ noticeIdentifier: "one", valueLow: 1, valueHigh: 1 }),
        notice({ noticeIdentifier: "from one", valueLow: 1, valueHigh: 8000 }),
        notice({ noticeIdentifier: "two", valueLow: 2, valueHigh: 2 }),
      ),
    });
    const all = (await run({ keywords: "security" })).output;
    expect(all.notices.map((n: Out) => [n.reference, n.value_low_gbp, n.value_high_gbp])).toEqual([
      ["penny", null, null],
      ["one", null, null],
      ["from one", null, 8000],
      ["two", 2, 2],
    ]);
    const { output } = await run({ keywords: "security", max_value_gbp: 10_000 });
    expect([ids(output), output.left_out.value_not_stated]).toEqual([["from one", "two"], 2]);
  });

  it("leaves out and counts a notice whose deadline has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T12:00:00Z") });
    serve({
      body: list(
        notice({ noticeIdentifier: "passed", deadlineDate: "2027-01-01T11:59:00Z" }),
        notice({ noticeIdentifier: "today", deadlineDate: "2027-01-01T12:01:00Z" }),
      ),
    });
    const { output } = await run({ keywords: "security" });
    expect(ids(output)).toEqual(["today"]);
    expect(output.left_out.deadline_passed).toBe(1);
    expect(output.summary).toContain("1 more left out because the deadline has passed");
  });

  it("does not call a euro value pounds", async () => {
    serve({ body: list(notice({ description: "The currency of this project is Euro (€). Security works.", valueLow: 600000 })) });
    expect((await run({ keywords: "security" })).output.notices[0]).toMatchObject({
      value_low_gbp: null,
      value_high_gbp: null,
      value_other_currency: { currency: "EUR", low: 600000, high: null },
    });
    expect((await run({ keywords: "security", min_value_gbp: 1 })).output).toMatchObject({ total_matches: 0, left_out: { value_not_stated: 1 } });
    expect(otherCurrency("Budget €50,000")).toBe("EUR");
    expect(otherCurrency("Currency: US dollars")).toBe("USD");
    for (const pounds of [
      "Euro 6 vehicles",
      "£50,000 (about €58,000)",
      "European partners",
      "The currency must be pounds sterling, not euros",
      "Bids in GBP; the currency exchange risk in euros is ours",
      "The currency is not euros",
      "Turnover over €2m required; value 100k GBP",
    ]) {
      expect(otherCurrency(pounds)).toBeNull();
    }
    expect(otherCurrency("The currency will be in euros")).toBe("EUR");
  });

  it("does not match a piece of an email address or phone number", async () => {
    serve({ body: list(notice()) });
    for (const keywords of ["7946", "0958", "com"]) {
      const { output } = await run({ keywords });
      expect([output.result, output.notices, output.left_out]).toEqual(["not_found", [], NONE_LEFT_OUT]);
    }
    serve({ body: list(notice({ description: "Write to a.sample@mail.test or b.sample @ mail.test" })) });
    for (const match of ["all_words", "any_word", "exact_phrase"]) {
      expect((await run({ keywords: "sample", match })).output.result).toBe("not_found");
    }
    // The words on either side of a contact detail are not a phrase, and the gap cannot be searched for.
    serve({ body: list(notice({ title: "Works", description: "Please call 020 7946 0958 before Friday" })) });
    expect((await run({ keywords: "call before friday", match: "exact_phrase" })).output.result).toBe("not_found");
    expect((await run({ keywords: "works \uFFFC", match: "exact_phrase" })).output.result).toBe("found");
  });

  it("[not-found] a whole list without the words is an answer that names what was not searched", async () => {
    serve({ body: list(notice()) });
    const { output } = await run({ keywords: "zzqxqv" });
    expect(output).toMatchObject({ result: "not_found", total_matches: 0, notices: [], truncated: false });
    expect(output.summary).toMatch(/^No open tender on Contracts Finder for all of: zzqxqv\. Words are matched by rule/);
    expect(output.left_out).toEqual(NONE_LEFT_OUT);
    expect(output.coverage_note).toContain("Find a Tender is not searched");
  });

  const failures: [string, Parameters<typeof serve>[0], string][] = [
    ["a server error", { status: 500, body: {} }, "HTTP 500"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a page that is not JSON", { text: "<html>Sorry, there is a problem</html>" }, "unexpected_reply"],
    ["a null reply", { text: "null" }, "unexpected_reply"],
    ["a reply without a list", { body: { hitCount: 0 } }, "unexpected_reply"],
    ["a count without its notices", { body: { hitCount: 7, noticeList: [] } }, "unexpected_reply"],
    ["an empty list, which the source never has", { body: { hitCount: 0, noticeList: [], maxHits: 1000 } }, "unexpected_reply"],
    ["far fewer notices than it has", { body: reply(FILLER.slice(1)) }, "unexpected_reply"],
    ["the same notice twice", { body: reply([...FILLER, FILLER[0]]) }, "unexpected_reply"],
    ["more notices than one reply holds", { body: { ...list(), hitCount: MAX_NOTICES + 1 } }, "list_capped"],
    ["notices in another shape", { body: list({ name: "x" }) }, "unexpected_reply"],
    ["notices that all have another status", { body: reply(FILLER.map((n) => ({ ...n, noticeStatus: "Live" }))) }, "unexpected_reply"],
    ["one notice of an unknown type", { body: list(notice(), notice({ noticeType: "Tender" })) }, "unexpected_reply"],
    ...(["description", "noticeIdentifier", "organisationName", "cpvCodes", "regionText", "valueLow", "valueHigh", "publishedDate", "deadlineDate"] as const).map(
      (field): [string, Parameters<typeof serve>[0], string] => [
        `${field} under another name`,
        { body: reply(FILLER.map(({ [field]: value, ...n }) => ({ ...n, [`${field}2`]: value }))) },
        "unexpected_reply",
      ],
    ),
    ...(
      [
        ["descriptions", { description: "" }],
        ["buyers", { organisationName: null }],
        ["CPV codes", { cpvCodes: "cleaning" }],
        ["regions", { regionText: "" }],
        ["values", { valueLow: "5000", valueHigh: "5000" }],
        ["deadlines", { deadlineDate: "31/12/2027" }],
      ] as [string, Out][]
    ).map(([name, over]): [string, Parameters<typeof serve>[0], string] => [
      `${name} that are all empty or unreadable`,
      { body: reply(FILLER.map((n) => ({ ...n, ...over }))) },
      "unexpected_reply",
    ]),
  ];
  it.each(failures)("[upstream-failure] %s fails unbilled and never reads as no tenders", async (_name, reply, code) => {
    serve(reply);
    const err = await failure({ keywords: "security" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).code).toBe(code);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
  });

  it("[upstream-failure] a rate-limit refusal holds calls for the five minutes the source asks for", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    serve({ status: 403, body: {} });
    const first = await failure({ keywords: "security" });
    expect(first).toMatchObject({ code: "rate_limited", retryable: false });
    // The breaker reads a 403 in the message as a login failure.
    expect((first as Error).message).not.toMatch(/40[13]/);
    expect(outcomeFromError(first)).toMatchObject({ billable: false, counts_against_capability: true });

    serve({ body: list(notice()) });
    const held = await failure({ keywords: "security" });
    expect(held).toMatchObject({ code: "rate_budget_spent", ownBudget: true });
    expect(outcomeFromError(held)).toMatchObject({ billable: false, counts_against_capability: false });
    vi.setSystemTime(Date.now() + 299_000);
    await expect(run({ keywords: "security" })).rejects.toThrow(/not sent/);
    expect(sent).toHaveLength(1);

    vi.setSystemTime(Date.now() + 2_000);
    expect((await run({ keywords: "security" })).output.result).toBe("found");
  });

  const bad: [string, Record<string, unknown>, RegExp][] = [
    ["nothing to search for", {}, /Provide 'keywords'/],
    ["only common words", { keywords: "the for of" }, /more than common words/],
    ["a letter on its own", { keywords: "C" }, /single letter on its own/],
    ["a letter beside a word", { keywords: "vitamin C" }, /single letter on its own \("c"\)/],
    ["C++, which would be searched as the letter C", { keywords: "C++ developer", match: "exact_phrase" }, /C\+\+ or C#/],
    ["C#", { keywords: "c#" }, /C\+\+ or C#/],
    ["an email address", { keywords: "alex@example.com" }, /not an email address or phone number/],
    ["a phone number", { keywords: "020 7946 0958" }, /not an email address or phone number/],
    ["keywords that are not text", { keywords: ["cleaning"] }, /'keywords' must be a string/],
    ["a short CPV code", { cpv_code: "9091" }, /'cpv_code' must be 8 digits/],
    ["an unknown region, which the source would ignore", { keywords: "roads", region: "Midlands" }, /'region' must be one of/],
    ["an unknown match", { keywords: "roads", match: "fuzzy" }, /'match' must be one of/],
    ["an unknown notice type", { keywords: "roads", notice_type: "award" }, /'notice_type' must be one of/],
    ["a date that does not exist", { keywords: "roads", deadline_to: "2027-02-30" }, /'deadline_to' must be a date/],
    ["dates in the wrong order", { keywords: "roads", deadline_from: "2027-02-01", deadline_to: "2027-01-01" }, /must be on or before/],
    ["values in the wrong order", { keywords: "roads", min_value_gbp: 10, max_value_gbp: 5 }, /must be at most/],
    ["a negative value", { keywords: "roads", min_value_gbp: -1 }, /amount in pounds/],
  ];
  it.each(bad)("[bad-input] refuses %s before any request", async (_name, input, message) => {
    serve({ body: list(notice()) });
    const err = await failure(input);
    expect((err as Error).message).toMatch(message);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    expect(sent).toHaveLength(0);
  });

  describe("two forms of a word: plurals, -ing and -ed", () => {
    const joined = `tax/taxes box/boxes bus/buses gas/gases lens/lenses ev/evs gp/gps tree/trees church/churches glass/glasses
      tie/ties taxi/taxis fly/flies supply/supplies supply/supplied supply/supplying woman/women child/children house/housing
      clean/cleaning cleaned/cleaning model/modelling travel/travelling control/controlled plan/planning wall/walling care/caring
      cares/caring hire/hiring fire/firing site/sited bid/bidding bed/bedding fit/fitting build/buildings service/servicing
      manage/managed process/processing agree/agreed kerb/kerbing dry/drying staff/staffing`.split(/\s+/);
    // Another word, or a form the rule does not know. The answer says which forms it matches.
    const apart = `office/officer car/caring cars/caring plan/planes sit/siting bar/bared news/new goods/good customs/custom ups/up hrs/hr
      unit/united even/evening manager/management electric/electrical community/communication flower/flow server/serving organ/organic
      cleaner/cleaning build/built analysis/analyses led/lead bus/us gas/ga ons/on`.split(/\s+/);
    const finds = async (a: string, b: string) => {
      serve({ body: list(notice({ title: `School ${b}`, description: PLAIN })) });
      return (await run({ keywords: `school ${a}` })).output.total_matches === 1;
    };

    it.each(joined.map((p) => p.split("/")))("%s and %s find each other", async (a, b) => {
      expect([sameWord(a, b), sameWord(b, a), await finds(a, b), await finds(b, a)]).toEqual([true, true, true, true]);
    });
    it.each(apart.map((p) => p.split("/")))("%s and %s do not", (a, b) => {
      expect([sameWord(a, b), sameWord(b, a)]).toEqual([false, false]);
    });
    it("matches each word exactly, in any case, and an accent however it is written", async () => {
      expect([await finds("bus", "BUS"), await finds("caf\u00e9", "cafe\u0301"), await finds("cafe\u0301", "caf\u00e9")]).toEqual([true, true, true]);
    });
    it("shows the form it found", async () => {
      serve({ body: list(notice({ title: "Planned works on minibuses and buses", description: PLAIN })) });
      const { output } = await run({ keywords: "bus planning" });
      expect(output.notices[0].matched_words).toEqual([
        { word: "bus", as_typed: true, found_as: ["buses"], found_in: ["title"] },
        { word: "planning", as_typed: false, found_as: ["planned"], found_in: ["title"] },
      ]);
      expect(output.summary).toContain("It has a word only in another form");
      expect(output.summary).toMatch(WORD_FORMS);
    });
  });

  describe("contact details, however they are typed", () => {
    // Written as code points, so the invisible and look-alike characters can be seen here.
    const contacts: [string, string][] = [
      ["en dashes", "020\u20137946\u20130958"],
      ["non-breaking hyphens", "020\u20117946\u20110958"],
      ["a slash", "07700/900123"],
      ["a letter before it", "T07700900123"],
      ["a word before it", "Tel02079460958"],
      ["44 without a plus", "447700900123"],
      ["44 with spaces", "44 20 7946 0958"],
      ["full-width digits", "\uff10\uff12\uff10 7946 0958"],
      ["zero-width spaces in a number", "0770\u200b0900\u200b123"],
      ["a full-width @", "a.sample\uff20council.gov.uk"],
      ["a zero-width space in an address", "a.sample\u200b@council\u200b.gov.uk"],
      ["a soft hyphen", "a.sam\u00adple@council.gov.uk"],
      ["an accented domain", "a.sample@caf\u00e9.example"],
      ["'at' as a word", "sample at council.gov.uk"],
      ["'at' and 'dot'", "sample [at] council [dot] gov [dot] uk"],
      ["(a) for @", "a.sample(a)council.gov.uk"],
      ["an extension", "020 7946 0958 ext 12"],
      ["a second number after a slash", "01632 960001 / 960002"],
      ["a second number after 'or'", "01632 960001 or 960002"],
      ["two numbers and a slash", "020 7946 0958 / 01632 960001".replace(" / ", "/")],
      ["a space after every digit", "0 7 7 0 0 9 0 0 1 2 3"],
      ["middle dots", "07700\u00b7900\u00b7123"],
      ["dots", "07.700.900.123"],
      ["underscores", "07700_900_123"],
      ["a comma", "01632,960001"],
      ["a colon", "01632:960001"],
      ["the country code in brackets", "(+44) 1632 960001"],
      ["the country code and dots", "+44.1632.960001"],
      ["no area code", "7946 0958"],
      ["a short free number", "0800 1111"],
    ];
    it.each(contacts)("%s: blanked, never matched, refused as a search", async (_name, contact) => {
      expect(withoutContacts(`Call ${contact} today`)).toMatch(/^Call \[contact removed\](?:\/\[contact removed\])? today$/);
      const blanked = withoutContacts(`Call ${contact}`);
      serve({
        body: list(
          notice({ title: `Lifts, call ${contact}`, organisationName: `Lifts, call ${contact}`, noticeIdentifier: `Call ${contact}`, description: `Lifts, call ${contact}` }),
        ),
      });
      const { output } = await run({ keywords: "lifts" });
      expect(output.notices[0]).toMatchObject({ title: `Lifts, ${blanked.replace("Call", "call")}`, buyer: `Lifts, ${blanked.replace("Call", "call")}`, reference: null });
      for (const keywords of ["900123", "0958", "960001", "960002", "1111", "sample council"]) expect((await run({ keywords })).output.total_matches).toBe(0);

      sent.length = 0;
      expect(((await failure({ keywords: `call ${contact}` })) as Error).message).toMatch(/not an email address or phone number/);
      expect(sent).toHaveLength(0);
    });

    it("blanks both of two numbers with a slash between them", () => {
      expect(withoutContacts("Call 020 7946 0958/020 7946 0959")).toBe("Call [contact removed]/[contact removed]");
    });

    it("leaves other text exactly as it was", () => {
      for (const text of [
        "Works \u2013 phase 2 \u00bd", "Opens 01/02/2026 12:00", "2019/S 061-140763", "DN 700/900 pipes", "Meet at St. Mary's", "Care at Home",
        "Apply at www.example.gov.uk", "Lot 44 1234", "ref 2024/0123", "PR012345", "Framework 2026-2030",
        "Call 2026-2030", "Open call 01/02/2026", "Call for 100000 meals", "09.30 1/2/2026", "Lots 0, 1, 2, 3, 4", "\u00a30 - \u00a3100,000,000", "tender_561623/1634516",
      ]) {
        expect(withoutContacts(text)).toBe(text);
      }
    });
  });

  describe("one list for every caller", () => {
    const MINUTE = 60_000;
    beforeEach(() => {
      resetListForTests();
      vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
    });
    const settle = (p: Promise<unknown>) => p.then((v) => v as { output: Out }, (e: unknown) => e as Error);
    /** The source answers only when told to. */
    const serveSlowly = () => {
      const answer: ((body: unknown) => void)[] = [];
      vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
        sent.push({ url: _url, criteria: {}, size: 0, init });
        return new Promise((done) => answer.push((body) => done(new Response(JSON.stringify(body)))));
      });
      return answer;
    };

    it("ten searches in a batch, five at a time, all answer from one read", async () => {
      const answer = serveSlowly();
      const words = Array.from({ length: 10 }, (_, i) => `word${i}`);
      const results: Out[] = [];
      let next = 0;
      const batch = Promise.all(Array.from({ length: 5 }, async () => { while (next < words.length) results.push((await search({ keywords: words[next++] })).output); }));
      await vi.advanceTimersByTimeAsync(8_000);
      expect(sent).toHaveLength(1);
      answer[0](list(notice({ title: "word7" })));
      await batch;
      expect(results).toHaveLength(10);
      expect(results.filter((o) => o.result === "found").map((o) => o.query.keywords)).toEqual(["word7"]);
      expect(sent).toHaveLength(1);
    });

    it("answers from the list for five minutes, then reads it again behind the answer", async () => {
      serve({ body: list(notice()) });
      await search({ keywords: "security" });
      await vi.advanceTimersByTimeAsync(5 * MINUTE - 1);
      expect((await search({ keywords: "other words" })).output.list_read_at).toBe("2026-12-23T12:00:00.000Z");
      expect(sent).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      const [a, b] = await Promise.all([search({ keywords: "security" }), search({ keywords: "cyber" })]);
      expect([a.output.list_read_at, b.output.list_read_at, b.provenance.fetched_at]).toEqual(Array(3).fill("2026-12-23T12:00:00.000Z"));
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveLength(2);
      expect((await search({ keywords: "security" })).output.list_read_at).toBe("2026-12-23T12:05:00.000Z");
    });

    it("[upstream-failure] sells a list for at most fifteen minutes, then fails unbilled", async () => {
      serve({ body: list(notice()) });
      await search({ keywords: "security" });
      serve({ status: 500, body: {} });
      await vi.advanceTimersByTimeAsync(6 * MINUTE);
      expect((await search({ keywords: "security" })).output.result).toBe("found");
      await vi.advanceTimersByTimeAsync(1_000);
      // One failed read, then the source is left alone for a minute.
      await search({ keywords: "security" });
      expect(sent).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(MINUTE);
      await search({ keywords: "security" });
      await vi.advanceTimersByTimeAsync(0);
      expect(sent).toHaveLength(3);

      vi.setSystemTime(new Date("2026-12-23T12:15:00Z"));
      const err = await settle(search({ keywords: "security" }));
      expect(err).toMatchObject({ code: "HTTP 500" });
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
    });

    it("drops the list from memory after fifteen minutes, though nobody asks", async () => {
      serve({ body: list(notice()) });
      await search({ keywords: "security" });
      await vi.advanceTimersByTimeAsync(15 * MINUTE - 1);
      expect(holdsListForTests()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(holdsListForTests()).toBe(false);
    });

    it("[upstream-failure] stops waiting after thirteen seconds, unbilled, and the next call has the list", async () => {
      const answer = serveSlowly();
      const slow = settle(search({ keywords: "security" }));
      await vi.advanceTimersByTimeAsync(13_000);
      const err = await slow;
      expect(err).toMatchObject({ code: "list_being_read", retryable: false });
      expect((err as Error).message).toContain("Retry in 10 seconds");
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
      await vi.advanceTimersByTimeAsync(5_000);
      answer[0](list(notice()));
      await vi.advanceTimersByTimeAsync(0);
      const { output } = await search({ keywords: "security" });
      expect([output.result, output.list_read_at, sent.length]).toEqual(["found", "2026-12-23T12:00:00.000Z", 1]);
    });

    it("keeps no contact details in memory", async () => {
      const text = searchableText(notice({ title: "Works, call 020 7946 0958", noticeIdentifier: "a.sample@example.com" }));
      expect(JSON.stringify(text)).not.toMatch(/7946|0958|sample@|alex@|example\.com/);
    });
  });

  it("reads text the source has escaped twice, and blanks contacts but not dates or references", () => {
    expect(plainText("St Matthew&amp;#039;s &amp; Co &#xA3;5")).toBe("St Matthew's & Co £5");
    for (const contact of ["020 7946 0958", "020.7946.0958", "+33 1 23 45 67 89", "(01632) 960123", "07700 900123", "+44 (0)20 7946 0958", "+44 7700 900123", "+44(0)1632960123", "0044 7700 900123", "7700900123", "a.b@c.gov.uk", "a.b [at] c.gov.uk", "a.b(at)c.org"]) {
      expect(withoutContacts(`Call ${contact} today`)).toBe("Call [contact removed] today");
    }
    for (const title of ["OJEU 2019/S 061-140763", "DPS000091 - 11.03.2024 - 11.00am", "Closes 24/11/2024 @ 10:00", "Closes @ 10.00am", "Care @ Home", "BIP916280981"]) {
      expect(withoutContacts(title)).toBe(title);
    }
  });

  it("cleans long repeated text quickly", () => {
    for (const piece of ["a", "a.", "1 ", "+", "(", "0 ", "0", "call ", "0. ", "€ ", "currency ", "a@"]) {
      const long = piece.repeat(100_000 / piece.length);
      const started = performance.now();
      searchableText({ title: long, description: long });
      otherCurrency(long.slice(0, 20_000));
      expect(performance.now() - started).toBeLessThan(5_000);
    }
  });

  it("gives no reference when a buyer typed a phone number there", async () => {
    serve({ body: list(notice({ noticeIdentifier: "Call 020 7946 0958" }), notice({ noticeIdentifier: "2019/S 061-140763" })) });
    expect(ids((await run({ keywords: "security" })).output)).toEqual([null, "2019/S 061-140763"]);
  });

  it("shows UK regions first when a notice lists every country", async () => {
    const countries = Array.from({ length: 200 }, (_, i) => `Country ${i}`);
    serve({ body: list(notice({ regionText: [...countries, "Scotland", "Wales", "Wales"].join(",") })) });
    const [n] = (await run({ keywords: "security", region: "Wales" })).output.notices;
    expect(n.regions.slice(0, 2)).toEqual(["Scotland", "Wales"]);
    expect([n.regions.length, n.regions_total]).toEqual([15, 202]);
  });
});
